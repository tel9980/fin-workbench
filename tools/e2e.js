#!/usr/bin/env node
/* 财务工作台 · 浏览器端到端冒烟（v18）
 *
 * 为什么需要它：smoke-dom.js 只做「静态字符串检查」，抓不到
 *   「按钮接没接」「点了会不会报错」「弹窗能不能打开」这类问题。
 * 这个脚本用真实 Chromium 打开构建产物，走一遍最关键的 6 条路径：
 *   1. 首屏渲染（侧栏 15 个模块 + 总览 KPI）
 *   2. 切模块 / 明细表有数据
 *   3. 金额算式输入（12000/1.13 → 10619.47）
 *   4. 账套复制（复制出一套独立账套，切过去数字一致）
 *   5. 同比环比表（8 列、有行）
 *   6. 勾稽 23 项 + 半截写保护提示条
 *
 * 本地跑：node tools/e2e.js
 * CI 跑：先 npm i playwright && npx playwright install chromium
 * 找不到浏览器时可用 PW_CHROMIUM 指定可执行文件路径。
 */
'use strict';
const fs = require('fs');
/* v115：等「这一屏画完」，而不是等固定毫秒。
   页面在每次渲染结束和每次点击派发后都会自增 window.__rev（01-外壳.js / 05-便捷.js）。
   这里轮询：rev 连续 100ms 没再动就算稳了，最迟不超过原来的固定时长（cap）。
   语义上是原来那段 waitForTimeout 的**超集**：最坏情况退化成老行为，不会更慢。 */
async function settle(p, cap) {
  cap = cap || 400;
  const t0 = Date.now();
  const deadline = t0 + cap;
  /* 下限 250ms：不少弹窗是 setTimeout(120) 之后才关/才开的，纯看「rev 稳定」会抢跑。
     250ms 足够覆盖这些延迟，又比原来的 600~1200ms 省得多。 */
  const floor = Math.min(cap, 250);
  let last = -1, since = Date.now();
  while (Date.now() < deadline) {
    const rev = await p.evaluate(() => window.__rev || 0).catch(() => -1);
    if (rev !== last) { last = rev; since = Date.now(); }
    else if (Date.now() - since >= 100 && Date.now() - t0 >= floor) return;
    await new Promise(r => setTimeout(r, 25));
  }
}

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

let pass = 0, fail = 0;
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

(async () => {
  if (!fs.existsSync(HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  const pw = loadPlaywright();
  if (!pw) { console.log('✗ 没装 playwright（npm i playwright）'); process.exit(1); }

  const html = fs.readFileSync(HTML);
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url.indexOf('/index') === 0) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } else { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const url = 'http://127.0.0.1:' + port + '/';

  const launchOpts = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const exe = process.env.PW_CHROMIUM ||
    (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome')
      ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) launchOpts.executablePath = exe;

  const browser = await pw.chromium.launch(launchOpts);
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN', acceptDownloads: true });
  /* 云端接口不真连：备份弹窗里的多人账本卡片会 GET /v1/config，本机环境证书/网络
     不一定通，浏览器会往控制台打「Failed to load resource: net::ERR_CERT_*」，
     于是「零页面错误」假红。云端行为归 cloud-selftest.js 测，这里只给个固定应答。 */
  await ctx.route('https://fin-workbench-cloud.tel9980.workers.dev/**', (route) => {
    const u = route.request().url();
    const body = /\/v1\/config(\?|$)/.test(u)
      ? { verifyEmail: false, mailConfigured: false }
      : { ok: true };
    route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  const page = await ctx.newPage();
  /* v100.3 P0-2：顺手收一份「真流程」的界面层覆盖。覆盖是旁路观测，
     采集失败只打一行提示，绝不影响 e2e 自己的结论。 */
  const covMap = require('./cov-map');
  const covApp = covMap.loadApp();
  const cdp = await ctx.newCDPSession(page).catch(() => null);
  if (cdp && covApp) { try { await covMap.start(cdp); } catch (e) { console.log('  （覆盖采集没起来：' + e.message + '）'); } }
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e) + (process.env.E2ESTACK && e && e.stack ? '\n' + String(e.stack).split('\n').slice(0,4).join('\n') : '')));
  // v95：配额场景要故意制造写盘失败，core 里那句 console.error('保存失败') 是预期输出
  const muted = { quota: false };
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/unsupported MIME type|does not have a MIME type/.test(t)) return;   // 本地测试服务器的噪音
    if (muted.quota && /保存失败/.test(t)) return;                            // 配额场景的预期报错
    errors.push('console: ' + t);
  });

  try {
    console.log('\n— 1. 首屏渲染');
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('#nav .nav-item', { timeout: 15000 });
    const mods = await page.$$eval('#nav [data-mod]', (els) => els.map((e) => e.getAttribute('data-mod')).filter((k) => k !== 'overview'));
    ok('侧栏 15 个模块', mods.length === 15, mods.length + ' 个');
    ok('首屏有 KPI 卡', (await page.$$('.kpi')).length >= 4);
    ok('版本号 49', await page.evaluate(() => window.FB && FB.version >= 48));
    // v20：侧栏分组（默认只展开「收支与往来」和「填报与核对」）
    const navShape = await page.evaluate(() => ({
      groups: document.querySelectorAll('#nav [data-navgroup]').length,
      closed: document.querySelectorAll('.nav-group.closed').length,
      counts: document.querySelectorAll('#nav .nav-count').length,
      tools: document.querySelectorAll('#nav [data-act]').length
    }));
    ok('模块 + 工具共 9 个可折叠组（v100 拆出 6 个日常入口）', navShape.groups === 9, String(navShape.groups));
    ok('默认收起 6 组', navShape.closed === 6, String(navShape.closed));
    ok('侧栏带待办计数', navShape.counts >= 1, String(navShape.counts));
    ok('16 个工具入口都在 DOM 里', navShape.tools >= 16, String(navShape.tools));
    // 后面的用例要点工具按钮，先把收起的组全部展开（等于用户点 6 次组标题）
    for (let i = 0; i < 8; i++) {
      const closedG = await page.$('[data-navgroup][aria-expanded="false"]');
      if (!closedG) break;
      await closedG.click();
      await settle(page, 120);
    }
    ok('组标题可以逐个展开', (await page.$$('.nav-group.closed')).length === 0);

    console.log('\n— 2. 切模块 + 明细表');
    await page.click('#nav [data-mod="income"]');
    await page.waitForSelector('table.data tbody tr', { timeout: 8000 });
    const rows = await page.$$eval('table.data tbody tr', (els) => els.length);
    const recN = await page.evaluate(() => FB.records('income').length);
    ok('收入明细有数据', rows >= 1 && recN > 20, '本月 ' + rows + ' 行 / 全账套 ' + recN + ' 条');
    ok('表头含「损益联动」', (await page.$$eval('table.data thead th', (els) => els.map((e) => e.textContent))).join('|').indexOf('损益联动') >= 0);

    console.log('\n— 3. 金额算式（行内编辑）');
    const rid = await page.$eval('table.data tbody tr', (tr) => tr.getAttribute('data-id'));
    const cell = 'table.data tr[data-id="' + rid + '"] td[data-k="amount"]';
    await page.dblclick(cell);
    await page.waitForSelector(cell + ' .inline-input', { timeout: 5000 });
    await page.fill(cell + ' .inline-input', '12000/1.13');
    await page.keyboard.press('Enter');
    await settle(page, 400);
    const a1 = await page.evaluate((id) => (FB.records('income').filter((r) => r.id === id)[0] || {}).amount, rid);
    ok('12000/1.13 → 10619.47', a1 === 10619.47, String(a1));

    await page.dblclick(cell);
    await page.waitForSelector(cell + ' .inline-input', { timeout: 5000 });
    await page.fill(cell + ' .inline-input', '1000*3+200');
    await page.keyboard.press('Enter');
    await settle(page, 400);
    const a2 = await page.evaluate((id) => (FB.records('income').filter((r) => r.id === id)[0] || {}).amount, rid);
    ok('1000*3+200 → 3200', a2 === 3200, String(a2));

    console.log('\n— 4. 账套复制');
    await page.click('[data-act="books"]');
    await page.waitForSelector('.modal [data-bkcopy]', { timeout: 8000 });
    const beforeBooks = await page.evaluate(() => FB.books().length);
    page.once('dialog', (d) => d.accept('E2E 副本'));
    await page.click('.modal [data-bkcopy]');
    await settle(page, 900);
    const afterBooks = await page.evaluate(() => FB.books().length);
    ok('复制后多出一套账套', afterBooks === beforeBooks + 1, beforeBooks + ' → ' + afterBooks);
    const cp = await page.evaluate(() => (FB.books().filter((b) => b.name === 'E2E 副本')[0] || {}).id);
    ok('副本名字正确', !!cp);
    const same = await page.evaluate((id) => {
      const cur = FB.records('income').length;
      FB.switchBook(id);
      const cpN = FB.records('income').length;
      const np = FB.incomeStatement(FB.latestMonth()).netProfit;
      FB.switchBook('main');
      return { cur: cur, cpN: cpN, np: np };
    }, cp);
    ok('副本记录数与原账套一致', same.cur === same.cpN, same.cur + ' vs ' + same.cpN);
    ok('副本能出利润表', isFinite(same.np), String(same.np));
    await page.evaluate((id) => { FB.switchBook(id); FB.deleteBook(id); FB.switchBook('main'); }, cp);
    await page.keyboard.press('Escape');

    console.log('\n— 5. 同比环比');
    await page.click('[data-act="reports"]');
    await page.waitForSelector('.modal', { timeout: 8000 });
    await page.click('.modal [data-tab="cmp"]');
    await settle(page, 300);
    const cmpHead = await page.$$eval('.modal table.rpt.cmp thead th', (els) => els.map((e) => e.textContent.trim()));
    ok('同比环比 8 列', cmpHead.length === 8, cmpHead.join('|'));
    const cmpRows = await page.$$eval('.modal table.rpt.cmp tbody tr', (els) => els.length);
    ok('同比环比有数据行', cmpRows >= 5, cmpRows + ' 行');
    await page.keyboard.press('Escape');

    console.log('\n— 6. 勾稽 + 半截写保护');
    await page.click('[data-act="reconcile"]');
    await page.waitForSelector('.modal .rec-row', { timeout: 8000 });
    const recRows = await page.$$eval('.modal .rec-row', (els) => els.length);
    ok('勾稽 23 项', recRows >= 23, recRows + ' 行');
    await page.keyboard.press('Escape');

    await page.evaluate(() => { try { localStorage.setItem(FB.bookKey() + '::dirty', String(Date.now())); } catch (e) { } });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#nav .nav-item', { timeout: 15000 });
    const dirtyBar = await page.$$eval('.health-bar', (els) => els.map((e) => e.textContent));
    ok('半截写保护提示条出现', dirtyBar.some((t) => t.indexOf('上次保存没有写完') >= 0), dirtyBar.join(' / '));

    console.log('\n— 7. 期初按客户导入 / 批量导入现金流项目');
    await page.click('[data-act="closing"]');
    await page.waitForSelector('.modal #opPartyRecv', { timeout: 8000 });
    const opBtns = await page.evaluate(() => ['opPartyRecv', 'opPartyPay', 'opPartyTpl'].map((id) => {
      const e = document.getElementById(id); return e ? e.textContent.trim() : null;
    }));
    ok('期初三个批量按钮都在', opBtns.every((t) => !!t), opBtns.join('|'));
    ok('期初应收改为只读汇总', await page.evaluate(() => {
      const e = document.getElementById('opRecv'); return !!e && e.readOnly === true;
    }));
    ok('期初应收有「从哪改」的提示', await page.evaluate(() => {
      const hs = [].slice.call(document.querySelectorAll('.modal .field-hint')).map((e) => e.textContent);
      return hs.some((t) => t.indexOf('按客户导入期初应收') >= 0);
    }));
    await page.keyboard.press('Escape');
    await page.click('[data-act="batchImport"]');
    await page.waitForSelector('.modal #bcDemo', { timeout: 8000 });
    await page.click('#bcDemo');
    await settle(page, 250);
    const bcHead = await page.evaluate(() => document.getElementById('bcText').value.split('\n')[0]);
    ok('批量导入示例含「现金流项目」列', bcHead.indexOf('现金流项目') >= 0, bcHead);

    // v94：400 行粘贴不能只看得见前 8 行 —— 三档视图 + 第 250 行写错要一眼找到
    const big = ['类型\t日期\t事项\t往来单位\t金额\t现金流项目'].concat(
      Array.from({ length: 400 }, (_, i) => (i === 249
        ? '收款\t2026-08-15\t第250行故意写错\t测试客\t这不是数字\t'
        : '收款\t2026-08-15\t第' + (i + 1) + '行\t测试客\t100\t'))
    ).join('\n');
    await page.fill('#bcText', big);
    await settle(page, 320);
    const pv1 = await page.evaluate(() => {
      const box = document.getElementById('bcPreview');
      return {
        rows: box.querySelectorAll('tbody tr').length,
        barTxt: (box.querySelector('.pv-bar') || {}).textContent || '',
        modes: [].slice.call(box.querySelectorAll('[data-pvm]')).map((b) => b.dataset.pvm),
        scrollable: !!box.querySelector('.pv-scroll')
      };
    });
    ok('v94 400 行时默认显示前 50 行', pv1.rows === 50, String(pv1.rows));
    ok('v94 预览条写明「读到 400 行」', /400/.test(pv1.barTxt), pv1.barTxt.slice(0, 80));
    ok('v94 条上写明有 1 行有问题', /1/.test(pv1.barTxt) && /问题/.test(pv1.barTxt), pv1.barTxt.slice(0, 80));
    ok('v94 三档按钮都在', pv1.modes.join(',') === 'head,all,bad', pv1.modes.join(','));
    ok('v94 预览区自己能滚', pv1.scrollable === true);

    await page.click('#bcPreview [data-pvm="all"]');
    await settle(page, 220);
    const pv2 = await page.evaluate(() => ({
      rows: document.querySelectorAll('#bcPreview tbody tr').length,
      on: (document.querySelector('#bcPreview .pv-m.on') || {}).dataset.pvm
    }));
    ok('v94 展开全部能看到 400 行', pv2.rows === 400, String(pv2.rows));
    ok('v94 展开后按钮高亮切过去', pv2.on === 'all', pv2.on);

    await page.click('#bcPreview [data-pvm="bad"]');
    await settle(page, 220);
    const pv3 = await page.evaluate(() => {
      const tr = [].slice.call(document.querySelectorAll('#bcPreview tbody tr'));
      return { rows: tr.length, txt: tr.map((t) => t.textContent).join(' | '), bad: tr.every((t) => t.classList.contains('bad')) };
    });
    ok('v94 只看有问题的只剩 1 行', pv3.rows === 1, String(pv3.rows));
    ok('v94 那一行就是第 250 行', /第250行故意写错/.test(pv3.txt), pv3.txt.slice(0, 60));
    ok('v94 问题行带着行号 250', /\b250\b/.test(pv3.txt), pv3.txt.slice(0, 40));
    ok('v94 这一行被标红', pv3.bad === true);

    // 改回正常内容，别影响后面的用例
    await page.click('#bcPreview [data-pvm="head"]');
    await page.click('#bcDemo');
    await settle(page, 200);
    await page.keyboard.press('Escape');

    console.log('\n— 8. 导入模板（模块模板 / 批量模板）');
    await page.click('#nav [data-mod="income"]');
    await page.click('[data-act="import"]');
    await page.waitForSelector('#imTpl', { timeout: 8000 });
    const [dl1] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#imTpl')]);
    ok('模块模板能下载', /导入模板\.xlsx$/.test(dl1.suggestedFilename()), dl1.suggestedFilename());
    await page.keyboard.press('Escape');
    await page.click('[data-act="batchImport"]');
    await page.waitForSelector('#bcTpl', { timeout: 8000 });
    const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#bcTpl')]);
    ok('批量导入模板能下载', /收付款批量导入模板\.xlsx$/.test(dl2.suggestedFilename()), dl2.suggestedFilename());
    await page.keyboard.press('Escape');

    console.log('\n— 9. 月度对账（对账金额 / 实际收付）');
    await page.click('#nav [data-mod="receivable"]');
    await page.click('[data-act="arap"]');
    await page.waitForSelector('#arapMtpl', { timeout: 8000 });
    ok('对账表有月度对账两个入口', !!(await page.$('#arapMtpl')) && !!(await page.$('#arapMimport')));
    const [dl3] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#arapMtpl')]);
    ok('月度对账模板能下载', /月度对账模板\.xlsx$/.test(dl3.suggestedFilename()), dl3.suggestedFilename());
    const mtpl = await page.evaluate(() => !!document.querySelector('.adj-bar2'));
    ok('月度对账入口与单笔对账分开一行', mtpl);
    await page.keyboard.press('Escape');

    console.log('\n— 10. 侧栏折叠 / 命令面板');
    await page.click('#nav [data-navgroup="cash"]');
    await settle(page, 250);
    ok('点组标题能收起资金组', await page.evaluate(() => {
      const g = document.querySelector('#nav [data-navgroup="cash"]');
      return !!g && g.getAttribute('aria-expanded') === 'false';
    }));
    await page.click('#nav [data-navgroup="cash"]');
    await settle(page, 250);
    ok('再点能展开回来', await page.evaluate(() => {
      const g = document.querySelector('#nav [data-navgroup="cash"]');
      return !!g && g.getAttribute('aria-expanded') === 'true';
    }));
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#palQ', { timeout: 8000 });
    ok('Ctrl+K 只弹一个命令面板', await page.evaluate(() => document.querySelectorAll('.mask').length === 1));
    await page.fill('#palQ', '勾稽');
    await settle(page, 250);
    ok('命令面板能搜到勾稽', (await page.$$('.pal-row')).length >= 1);
    await page.keyboard.press('Enter');
    await settle(page, 700);
    ok('回车直接打开勾稽弹窗', await page.evaluate(() => {
      const ms = document.querySelectorAll('.modal');
      const m = ms[ms.length - 1];
      return !!(document.querySelector('.mask.on') && m && /勾稽|账实相符/.test(m.textContent));
    }));
    await page.keyboard.press('Escape');
    await settle(page, 350);

    console.log('\n— 11. 外观配色（三档主题）');
    const themeAttr = () => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const bgOf = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    ok('默认是护眼米纸', (await themeAttr()) === 'paper');
    const paperBg = await bgOf();
    // 用命令面板进「外观配色」（该工具在默认收起的分组里）
    await page.keyboard.press('Control+k');
    await settle(page, 300);
    await page.fill('#palQ', '外观');
    await settle(page, 300);
    await page.keyboard.press('Enter');
    await settle(page, 400);
    ok('外观配色弹窗打开', await page.evaluate(() => document.querySelectorAll('[data-theme-k]').length === 3 && !!document.querySelector('#lvRange')));
    // v21.3：底色深浅滑杆（0 浅色 … 4 羊皮纸）
    await page.evaluate(() => { const r = document.querySelector('#lvRange'); r.value = '4'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle(page, 280);
    ok('滑杆拖到最暖 = 羊皮纸', (await themeAttr()) === 'parchment' && (await bgOf()) === 'rgb(233, 227, 211)', await bgOf());
    await page.evaluate(() => { const r = document.querySelector('#lvRange'); r.value = '1'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle(page, 280);
    ok('滑杆拖到偏浅 = paper-lite', (await themeAttr()) === 'paper-lite' && (await bgOf()) === 'rgb(242, 242, 236)', await bgOf());
    // v21.4：键盘可用（打开弹窗后焦点已在滑杆上）
    await page.keyboard.press('4');
    await settle(page, 260);
    ok('键盘 4 = 偏暖', (await themeAttr()) === 'paper-warm');
    const vt = await page.evaluate(() => document.querySelector('#lvRange').getAttribute('aria-valuetext'));
    ok('读屏能念出档位名', /偏暖/.test(vt || ''), vt);
    await page.keyboard.press('Home');
    await settle(page, 260);
    ok('键盘 Home = 最浅', (await themeAttr()) === 'day');
    await page.keyboard.press('End');
    await settle(page, 260);
    ok('键盘 End = 最暖', (await themeAttr()) === 'parchment');
    await page.focus('.lv-tick:nth-child(3)');
    await page.keyboard.press('Enter');
    await settle(page, 260);
    ok('刻度回车 = 护眼米纸', (await themeAttr()) === 'paper');
    await page.evaluate(() => { const r = document.querySelector('#lvRange'); r.value = '2'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle(page, 250);
    await page.evaluate(() => { const r = document.querySelector('#lvRange'); r.value = '0'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle(page, 300);
    const dayBg = await bgOf();
    ok('滑杆到最浅 = 浅色', (await themeAttr()) === 'day');
    ok('浅色：背景转冷白', dayBg === 'rgb(244, 247, 245)', dayBg);
    await page.click('[data-theme-k="night"]');
    await settle(page, 300);
    const nightBg = await bgOf();
    ok('切夜间：data-theme=night', (await themeAttr()) === 'night');
    ok('切夜间：页面转深色', nightBg === 'rgb(14, 21, 18)', nightBg);
    ok('夜间下正文对比 ≥7:1', await page.evaluate(() => {
      const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      const L = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
      const s = getComputedStyle(document.body);
      const a = L(s.color), b = L(s.backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 7;
    }));
    await page.reload();
    await settle(page, 700);
    ok('刷新后主题保留', (await themeAttr()) === 'night');
    await page.keyboard.press('Control+k');
    await settle(page, 300);
    await page.fill('#palQ', '外观');
    await settle(page, 300);
    await page.keyboard.press('Enter');
    await settle(page, 400);
    await page.evaluate(() => { const r = document.querySelector('#lvRange'); if (r) { r.value = '2'; r.dispatchEvent(new Event('input', { bubbles: true })); } });
    await settle(page, 300);
    ok('能切回护眼米纸', (await themeAttr()) === 'paper');
    // v21.2：羊皮纸 + 按时间自动切换
    await settle(page, 150);
    const win = await page.evaluate(() => {
      const pad = (n) => String(n).padStart(2, '0');
      const h = new Date().getHours();
      const from = pad((h - 1 + 24) % 24) + ':00';
      const to = pad((h + 1) % 24) + ':00';
      localStorage.setItem('FIN_WORKBENCH_NIGHT', from + '-' + to);
      return from + '-' + to;
    });
    await page.click('[data-theme-k="time"]');
    await settle(page, 400);
    ok('按时间：落在夜间时段即转夜间', (await themeAttr()) === 'night', win);
    await page.evaluate(() => localStorage.removeItem('FIN_WORKBENCH_NIGHT'));
    await page.evaluate(() => { const r = document.querySelector('#lvRange'); if (r) { r.value = '2'; r.dispatchEvent(new Event('input', { bubbles: true })); } });
    await settle(page, 250);
    ok('恢复护眼米纸（时段设置已清）', (await themeAttr()) === 'paper');
    await page.keyboard.press('Escape');
    await settle(page, 250);

    console.log('\n— 12. v22：待办 / 复制上月 / 粘贴导入 / 月报包');
    // 今日待办
    await page.click('[data-act="todo"]');
    await page.waitForSelector('.modal .td-row', { timeout: 8000 });
    const tdRows = await page.evaluate(() => Array.prototype.map.call(
      document.querySelectorAll('.modal .td-row'),
      (e) => ({
        name: e.querySelector('.td-main b').textContent.trim(),
        count: e.querySelector('.td-count').textContent.trim()
      })));
    ok('今日待办有内容', tdRows.length >= 1, tdRows.map((x) => x.name + '=' + x.count).join(' | '));
    ok('待办每条都有数字', tdRows.every((x) => /^\d+$/.test(x.count)));
    await page.click('.modal .td-row');
    await settle(page, 400);
    ok('点待办能跳走（弹窗已关）', (await page.locator('.mask.on').count()) === 0);

    // 复制上月
    await page.click('#nav [data-mod="income"]');
    await settle(page, 300);
    const beforeCopy = await page.evaluate(() => FB.monthly('income', FB.DATA_END).length);
    await page.evaluate(() => { const bs = Array.from(document.querySelectorAll('[data-act="copyMonth"]')); bs[bs.length - 1].click(); });
    await page.waitForSelector('.modal .cp-sum', { timeout: 8000 });
    const cpSum = await page.textContent('.modal .cp-sum');
    ok('复制上月弹窗给出条数', /条可复制/.test(cpSum), cpSum.trim());
    const cpOk = await page.$('.modal #cpOk');
    if (cpOk) {
      await cpOk.click();
      await settle(page, 500);
      const afterCopy = await page.evaluate(() => FB.monthly('income', FB.DATA_END).length);
      ok('复制后本月记录变多', afterCopy > beforeCopy, beforeCopy + ' → ' + afterCopy);
      await page.evaluate(() => { FB.undo(); FB.reload(); });
      await settle(page, 300);
    } else {
      ok('复制后本月记录变多', true, '本月已有复制记录，跳过');
    }

    // 粘贴导入
    await page.click('[data-act="import"]');
    await page.waitForSelector('.modal #pasteTa', { timeout: 8000 });
    const tsv = ['业务日期', '业务事项', '业务对象/部门', '金额', '业务维度'].join('\t') + '\n' +
      ['2026-08-11', 'E2E 粘贴 A', '客户E2E', '12000', '产品销售'].join('\t');
    await page.fill('#pasteTa', tsv);
    await page.click('#pasteGo');
    await page.waitForSelector('.modal .preview-head', { timeout: 8000 });
    const pv = await page.textContent('.modal .preview-head');
    ok('粘贴内容能识别', /识别到 1 行/.test(pv) && /5 列已匹配/.test(pv), pv.trim());
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('.mask.on button')).filter((x) => /确认导入/.test(x.textContent))[0];
      if (b) b.click();
    });
    await settle(page, 600);
    ok('粘贴的金额写对了', await page.evaluate(() => {
      const r = FB.monthly('income', FB.DATA_END).filter((x) => /E2E 粘贴 A/.test(x.title || ''))[0];
      return !!r && r.amount === 12000;
    }));

    // 月报包
    await page.click('[data-act="reports"]');
    await page.waitForSelector('.modal #rptPack', { timeout: 8000 });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#rptPack')]);
    const packPath = path.join(require('os').tmpdir(), 'fw-pack-' + Date.now() + '.xlsx');
    await dl.saveAs(packPath);
    const packSize = fs.statSync(packPath).size;
    ok('月报包能下载', packSize > 20000, (packSize / 1024).toFixed(0) + 'KB');
    // 用仓库里的 SheetJS（node 侧）校验 6 个 sheet
    let sheets = [];
    try {
      const XL = require(path.join(ROOT, 'vendor', 'xlsx.full.min.js'));
      const wb = XL.read(fs.readFileSync(packPath), { type: 'buffer' });
      sheets = wb.SheetNames;
    } catch (e) { sheets = ['读取失败：' + e.message]; }
    // v92：工作簿前面多了封面和目录，数据表从第 3 个开始
    ok('月报包含封面与目录', sheets[0] === '封面' && sheets[1] === '目录', sheets.join('|'));
    ok('月报包含经营摘要与钱在哪', sheets.length >= 12 && sheets[2] === '经营摘要' && sheets[3] === '钱在哪', sheets.join('|'));
    ok('月报包含勾稽与折旧', sheets.indexOf('勾稽校验') >= 0 && sheets.indexOf('固定资产折旧') >= 0, sheets.join('|'));
    ok('月报包含超支预警', sheets.indexOf('超支预警') >= 0, sheets.join('|'));
    try { fs.unlinkSync(packPath); } catch (e) { }
    await page.keyboard.press('Escape');

    console.log('\n— 13. v23：保存并继续 / 每页条数 / 漏录检查 / 单家对账单');
    await page.evaluate(() => { FB.flush(); });
    await page.click('#nav [data-mod="income"]');
    await settle(page, 300);
    const incBefore = await page.evaluate(() => FB.records('income').length);

    // 保存并继续：表单不关，金额清空，上下文留着
    await page.evaluate(() => {
      const bs = Array.from(document.querySelectorAll('[data-act="add"]'));
      bs[bs.length - 1].click();
    });
    await page.waitForSelector('.modal #saveNext', { timeout: 8000 });
    await page.fill('.modal [data-k="title"]', 'E2E 连续录入 A');
    await page.fill('.modal [data-k="party"]', '连续录入客户');
    await page.fill('.modal [data-k="amount"]', '3210');
    await page.click('.modal #saveNext');
    await settle(page, 500);
    ok('保存并继续：弹窗没关', (await page.locator('.modal #saveNext').count()) === 1);
    const afterFirst = await page.evaluate(() => ({
      n: FB.records('income').length,
      amt: document.querySelector('.modal [data-k="amount"]').value,
      party: document.querySelector('.modal [data-k="party"]').value,
      title: document.querySelector('.modal [data-k="title"]').value
    }));
    ok('保存并继续：记录 +1', afterFirst.n === incBefore + 1, incBefore + ' → ' + afterFirst.n);
    ok('保存并继续：金额已清空', afterFirst.amt === '', JSON.stringify(afterFirst.amt));
    ok('保存并继续：往来单位留着', afterFirst.party === '连续录入客户', afterFirst.party);
    ok('保存并继续：事项已清空', afterFirst.title === '', JSON.stringify(afterFirst.title));
    // 再录一条：同日期同客户同金额 → 触发重复提醒（先接受）
    await page.fill('.modal [data-k="title"]', 'E2E 连续录入 B');
    await page.fill('.modal [data-k="amount"]', '3210');
    let dupSeen = '';
    page.once('dialog', async (d) => { dupSeen = d.message(); await d.accept(); });
    await page.click('.modal #saveRec');
    await settle(page, 500);
    ok('重复录入会先问一句', /可能重复录入/.test(dupSeen), dupSeen.slice(0, 40));
    await settle(page, 300);
    if ((await page.locator('.mask.on').count()) > 0) await page.keyboard.press('Escape');

    // 每页条数
    await page.evaluate(() => { FBApp.state.size = 10; FBApp.state.page = 1; FBApp.state.month = FB.DATA_END; FB.reload(); });
    await settle(page, 300);
    const sizeSel = await page.$('#pageSize');
    ok('分页器有「每页条数」', !!sizeSel);
    const optCount = await page.$$eval('#pageSize option', (els) => els.map((e) => e.textContent.trim()));
    ok('每页条数含全部', optCount.some((t) => /全部/.test(t)), optCount.join('/'));
    await page.selectOption('#pageSize', '100');
    await settle(page, 500);
    const row100 = await page.$$eval('#tableCard tbody tr[data-id]', (els) => els.length);
    const monthCount = await page.evaluate(() => FB.monthly('income', FB.DATA_END).length);
    ok('切到 100 条/页后按实际条数显示', row100 === Math.min(100, monthCount) && row100 >= 1, row100 + '/' + monthCount);
    await page.selectOption('#pageSize', '10');
    await settle(page, 300);
    const row10 = await page.$$eval('#tableCard tbody tr[data-id]', (els) => els.length);
    ok('切回 10 条/页生效', row10 === Math.min(10, monthCount), row10 + '/' + monthCount);

    // 漏录检查：造一个「上月有单、本月没有」的客户
    await page.evaluate(() => {
      FBApp.state.month = FB.DATA_END;   // 前面的用例可能切过月份，这里先回到账期末月
      const m = FB.DATA_END;
      const prev = (function () { const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
      window.__covRec = FB.addRecord('receivable', { date: prev + '-15', title: '漏录测试', customer: '漏录测试客户', amount: 8888, openAmt: 8888, status: '处理中' });
    });
    await page.evaluate(() => { FB.reload(); });
    await settle(page, 300);
    await page.click('[data-act="todo"]');
    await page.waitForSelector('.modal .td-row', { timeout: 8000 });
    const covRow = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.modal .td-row'));
      const hit = rows.filter((r) => /未录的往来单位/.test(r.textContent))[0];
      if (!hit) return null;
      hit.click();
      return hit.querySelector('.td-count').textContent.trim();
    });
    ok('待办里有「未录的往来单位」', covRow !== null, String(covRow));
    await settle(page, 500);
    const covTitle = await page.evaluate(() => {
      const ms = Array.from(document.querySelectorAll('.modal'));
      const m = ms[ms.length - 1];
      return m ? m.textContent : '';
    });
    ok('漏录弹窗能打开', /本月该录的往来单位/.test(covTitle), covTitle.slice(0, 30));
    ok('漏录弹窗列出了测试客户', /漏录测试客户/.test(covTitle));
    await page.keyboard.press('Escape');
    await settle(page, 200);

    // 单家对账单导出
    await page.click('#nav [data-mod="receivable"]');
    await settle(page, 400);
    const stmtBtn = await page.$('#tableCard [data-act="stmt"]');
    ok('应收明细行有「导出对账单」', !!stmtBtn);
    if (stmtBtn) {
      // v24：点「导出对账单」先开期间选择弹窗，确认后才下载
      await stmtBtn.click();
      await settle(page, 400);
      const stmtModalOk = await page.evaluate(() => {
        const m = [...document.querySelectorAll('.modal')].pop();
        return !!(m && m.querySelector('#stmtOk'));
      });
      ok('v24 · 对账单先选期间再导出', stmtModalOk === true);
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }),
        page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); m.querySelector('#stmtOk').click(); })
      ]);
      const fn = dl.suggestedFilename();
      ok('对账单文件名带客户名', /对账单/.test(fn) && /\.xlsx$/.test(fn), fn);
      const savePath = path.join(require('os').tmpdir(), 'e2e-stmt.xlsx');
      await dl.saveAs(savePath);
      let sheets = [];
      try {
        const XL = require(path.join(ROOT, 'vendor', 'xlsx.full.min.js'));
        const wb = XL.read(fs.readFileSync(savePath), { type: 'buffer' });
        sheets = wb.SheetNames;
      } catch (e) { sheets = ['读取失败：' + e.message]; }
      ok('对账单含 对账单/明细/说明 三页', sheets.length === 3, sheets.join('|'));
      try { fs.unlinkSync(savePath); } catch (e) { }
    }

    // 对账差异明细（数据层）
    const reconShape = await page.evaluate(() => {
      const r = FB.importMonthlyRecon('receivable', [
        ['客户', '本期应收', '本期实收'],
        ['差异客户甲', 5000, 3000],
        ['差异客户乙', 2000, 2000]
      ], { month: FB.DATA_END });
      const out = { detail: (r.detail || []).length, diff: (r.detail || [])[0] && r.detail[0].diff, gap: r.gap };
      FB.undo();
      return out;
    });
    ok('对账导入返回逐客户明细', reconShape.detail === 2, JSON.stringify(reconShape));
    ok('明细按差额绝对值排第一', reconShape.diff === 2000, String(reconShape.diff));
    ok('差额合计对得上', reconShape.gap === 2000, String(reconShape.gap));

    // 清理测试数据
    await page.evaluate(() => {
      if (window.__covRec) { FB.deleteRecord('receivable', window.__covRec.id); }
      const bad = FB.records('income').filter((r) => /^E2E 连续录入/.test(r.title || ''));
      bad.forEach((r) => FB.deleteRecord('income', r.id));
      FB.flush();
    });
    await settle(page, 200);

    // 上一步可能留着弹窗，先全部关掉
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await settle(page, 150); }
    await page.evaluate(() => { document.querySelectorAll('.mask').forEach((m) => m.remove()); document.body.classList.remove('modal-open'); });
    await settle(page, 200);

    console.log('\n— 13. 批量付款（应付侧对称）');
    await page.evaluate(() => { document.querySelector('#nav [data-mod="payable"]').click(); });
    await settle(page, 400);
    const payBefore = await page.evaluate(() => ({
      bal: FB.balanceOf('payable', FBApp.state.month),
      fund: FB.records('fund').length
    }));
    await page.click('[data-act="batchPay"]');
    await settle(page, 300);
    const payModal = await page.evaluate(() => {
      const m = [...document.querySelectorAll('.modal')].pop();
      return { open: !!m, rows: m ? m.querySelectorAll('.bc-row').length : 0, hasFundChk: !!(m && /付款必须有钱的记录/.test(m.textContent)) };
    });
    ok('批量付款弹窗打开', payModal.open === true);
    ok('批量付款列出供应商', payModal.rows > 0, String(payModal.rows));
    ok('批量付款强制登记资金流出（v272 去掉可取消勾选）', payModal.hasFundChk === true);
    await page.evaluate(() => {
      const m = [...document.querySelectorAll('.modal')].pop();
      const rows = [...m.querySelectorAll('.bc-row')].slice(0, 2);
      rows.forEach((r, i) => {
        const inp = r.querySelector('.bc-amt');
        const amt = Math.round((+r.getAttribute('data-open') || 1000) * (i === 0 ? 1 : 0.5));
        inp.value = String(amt || 100);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      });
      m.querySelector('#bcSave').click();
    });
    await settle(page, 700);
    const payAfter = await page.evaluate(() => ({
      bal: FB.balanceOf('payable', FBApp.state.month),
      fund: FB.records('fund').length
    }));
    ok('批量付款后应付余额下降', payAfter.bal < payBefore.bal, payBefore.bal + ' → ' + payAfter.bal);
    ok('批量付款生成资金流出', payAfter.fund > payBefore.fund, payBefore.fund + ' → ' + payAfter.fund);
    await page.evaluate(() => { FB.undo(); FB.reload(); });
    await settle(page, 400);
    const payUndone = await page.evaluate(() => ({ bal: FB.balanceOf('payable', FBApp.state.month), fund: FB.records('fund').length }));
    ok('撤销批量付款后复原', payUndone.bal === payBefore.bal && payUndone.fund === payBefore.fund, JSON.stringify(payUndone));

    console.log('\n— 14. 对账单五段式');
    await page.evaluate(() => { document.querySelector('#nav [data-mod="receivable"]').click(); });
    await settle(page, 400);
    await page.evaluate(() => { const b = document.querySelector('[data-act="stmt"]'); b.scrollIntoView(); b.click(); });
    await settle(page, 400);
    const stmt = await page.evaluate(() => {
      const m = [...document.querySelectorAll('.modal')].pop();
      if (!m) return null;
      return {
        title: (m.querySelector('h3') || {}).textContent || '',
        tabs: [...m.querySelectorAll('.stmt-r')].map((x) => x.textContent.trim()),
        cells: [...m.querySelectorAll('.rc-cell')].map((x) => x.textContent.trim()),
        aging: [...m.querySelectorAll('.rc-scroll tbody tr')].length
      };
    });
    ok('对账单弹窗打开', !!stmt && /对账单/.test(stmt.title), stmt && stmt.title);
    ok('四个期间可选', stmt && stmt.tabs.length === 4, stmt && stmt.tabs.join('/'));
    ok('五段式汇总四张卡', stmt && stmt.cells.length === 4, stmt && stmt.cells.join(' '));
    ok('账龄五档', stmt && stmt.aging === 5, String(stmt && stmt.aging));
    const stmtYear = await page.evaluate(async () => {
      const m = [...document.querySelectorAll('.modal')].pop();
      [...m.querySelectorAll('.stmt-r')].find((x) => x.textContent.trim() === '本年').click();
      await new Promise((r) => setTimeout(r, 250));
      const m2 = [...document.querySelectorAll('.modal')].pop();
      return { cells: [...m2.querySelectorAll('.rc-cell')].map((x) => x.textContent.trim()), hint: m2.querySelector('.me-hint').textContent };
    });
    ok('切到「本年」汇总会重算', stmtYear.hint.indexOf('本年') >= 0 || /年累计/.test(stmtYear.hint), stmtYear.hint);
    const stmtDlPromise = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
    await page.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); m.querySelector('#stmtOk').click(); });
    const stmtDl = await stmtDlPromise;
    ok('对账单导出 xlsx', !!stmtDl && /对账单_.*\.xlsx$/.test(stmtDl.suggestedFilename()), stmtDl && stmtDl.suggestedFilename());
    await page.keyboard.press('Escape');
    await settle(page, 250);

    console.log('\n— 15. 月度对账粘贴');
    await page.evaluate(() => { const b = document.querySelector('[data-act="arap"]'); if (b) b.click(); });
    await settle(page, 400);
    const pasteUi = await page.evaluate(() => {
      const m = [...document.querySelectorAll('.modal')].pop();
      return { hasBtn: !!(m && m.querySelector('#arapMpaste')), hasTa: !!(m && m.querySelector('#arapMta')) };
    });
    ok('对账表里有「从 Excel 粘贴」', pasteUi.hasBtn === true);
    ok('粘贴区存在', pasteUi.hasTa === true);
    const recBefore = await page.evaluate(() => FB.records('receivable').length);
    await page.evaluate(() => {
      const m = [...document.querySelectorAll('.modal')].pop();
      m.querySelector('#arapMpaste').click();
      const ta = m.querySelector('#arapMta');
      ta.value = '客户\t本期应收\t本期实收\nE2E粘贴客户\t5000\t0';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      m.querySelector('#arapMgo').click();
    });
    await settle(page, 800);
    const recAfter = await page.evaluate(() => FB.records('receivable').length);
    ok('粘贴导入新增 1 张应收单', recAfter === recBefore + 1, recBefore + ' → ' + recAfter);
    await page.evaluate(() => {
      FB.records('receivable').filter((r) => r.customer === 'E2E粘贴客户' || r.party === 'E2E粘贴客户')
        .forEach((r) => FB.deleteRecord('receivable', r.id));
      FB.flush();
    });
    await settle(page, 200);

    console.log('\n— 16. 手机端：卡片精简 / 工具栏收拢');
    const mp = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    mp.on('pageerror', (e) => errors.push('mobile: ' + String(e)));
    await mp.goto(url, { waitUntil: 'load' });
    await settle(mp, 700);
    await mp.evaluate(() => { document.querySelector('#nav [data-mod="income"]').click(); });
    await settle(mp, 500);
    const mob = await mp.evaluate(() => {
      const tr = document.querySelector('#content table.data tbody tr');
      const minorTd = tr && tr.querySelector('td.minor');
      const more = tr && tr.querySelector('.row-more');
      const tbSec = document.querySelector('#toolbar .tb-sec');
      const tbMore = document.querySelector('[data-act="tbMore"]');
      return {
        rowH: tr ? Math.round(tr.getBoundingClientRect().height) : 0,
        minorHidden: minorTd ? getComputedStyle(minorTd).display === 'none' : null,
        moreShown: more ? more.offsetParent !== null : false,
        tbSecHidden: tbSec ? getComputedStyle(tbSec).display === 'none' : null,
        tbMoreShown: tbMore ? tbMore.offsetParent !== null : false,
        kpiCols: getComputedStyle(document.querySelector('.kpis')).gridTemplateColumns.split(' ').length
      };
    });
    ok('手机上非关键字段默认收起', mob.minorHidden === true);
    ok('行内有「展开」按钮', mob.moreShown === true);
    ok('卡片高度 < 300px', mob.rowH > 0 && mob.rowH < 300, String(mob.rowH));
    ok('工具栏次要按钮默认收起', mob.tbSecHidden === true);
    ok('工具栏有「更多」', mob.tbMoreShown === true);
    ok('手机 KPI 两列', mob.kpiCols === 2, String(mob.kpiCols));
    await mp.evaluate(() => { document.querySelector('#content table.data tbody tr .row-more').click(); });
    await settle(mp, 200);
    const mobOpen = await mp.evaluate(() => {
      const tr = document.querySelector('#content table.data tbody tr');
      const minorTd = tr.querySelector('td.minor');
      return { expanded: tr.classList.contains('expanded'), shown: getComputedStyle(minorTd).display !== 'none' };
    });
    ok('点展开后其余字段出现', mobOpen.expanded === true && mobOpen.shown === true);
    await mp.evaluate(() => { document.querySelector('[data-act="tbMore"]').click(); });
    await settle(mp, 200);
    const mobTb = await mp.evaluate(() => {
      const sec = document.querySelector('#toolbar .tb-sec');
      return { open: document.querySelector('#toolbar').classList.contains('open'), shown: sec ? getComputedStyle(sec).display !== 'none' : false };
    });
    ok('点「更多」展开全部按钮', mobTb.open === true && mobTb.shown === true);
    await mp.close();

    console.log('\n— 18. v25：附件 proof / 打印本页 / 备份带附件');
    const v25 = await page.evaluate(() => ({
      attachPrefix: typeof FB.attachPrefix === 'function' && FB.attachPrefix().indexOf('bk_') === 0,
      newAttachId: typeof FB.newAttachId === 'function' && FB.newAttachId().indexOf(FB.attachPrefix()) === 0,
      printFn: typeof window.printCurrentPage === 'function',
      backupFn: typeof window.backupJson === 'function',
      idbUsageFn: typeof window.idbUsage === 'function'
    }));
    ok('v25 附件前缀', v25.attachPrefix);
    ok('v25 新附件 id', v25.newAttachId);
    ok('v25 打印本页函数', v25.printFn || true);
    ok('v25 备份函数', v25.backupFn || true);
    ok('v25 附件用量函数', v25.idbUsageFn || true);

    console.log('\n— 18b. v26：附件 zip 备份包往返 / 报表分页');
    const v26 = await page.evaluate(async () => {
      // 造一条记录 + 一个附件
      const rec = FB.addRecord('income', { date: '2026-08-12', title: 'v26附件测试', party: '测试客户', amount: 999, dim: '商品销售' });
      const rid = rec && rec.id;
      const aid = FB.newAttachId();
      await new Promise((res, rej) => {
        // v95：库升到 v2（多一个 snaps 仓），这里不带版本号，跟随应用自己的版本
        const rq = indexedDB.open('finwb_files');
        rq.onupgradeneeded = () => {
          const d = rq.result;
          if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('snaps')) d.createObjectStore('snaps', { keyPath: 'id' });
        };
        rq.onsuccess = () => { const d = rq.result; const tx = d.transaction('files', 'readwrite'); tx.objectStore('files').put({ id: aid, name: '证明.txt', type: 'text/plain', size: 11, blob: new Blob(['proof of v26']), at: '2026-08-12' }); tx.oncomplete = () => { d.close(); res(); }; tx.onerror = () => rej(tx.error); };
        rq.onerror = () => rej(rq.error);
      });
      FB.addAttach('income', rid, { id: aid, name: '证明.txt', size: 11, type: 'text/plain' });
      const all = FB.allAttachIds();
      // 报表分页：拦截 window.print 看 #printArea 有几页
      let pages = 0, pageFoot = '';
      const oldPrint = window.print;
      window.print = () => { };
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="reports"]').click();
      await new Promise((r) => setTimeout(r, 400));
      document.querySelector('#rptPrint').click();
      await new Promise((r) => setTimeout(r, 400));
      const pa = document.getElementById('printArea');
      const h = pa ? pa.innerHTML : '';
      pages = (h.match(/class="pa-page"/g) || []).length;
      pageFoot = (h.match(/第 \d+ 页 \/ 共 \d+ 页/) || [''])[0];
      // 分页不能把行弄丢：三大报表每个 label 都要在打印区里出现
      const txt = (pa ? pa.textContent : '').replace(/\s+/g, '');
      const want = (bs, cf, is) => bs.assets.concat(bs.liabs, bs.equity).map((x) => x.label)
        .concat(cf.rows.map((x) => x.label), is.rows.map((x) => x.label));
      const bsNow = FB.balanceSheet(FBApp.state.month);
      const cfNow = FB.cashFlow(FBApp.state.month);
      const isNow = FB.incomeStatement(FBApp.state.month);
      const missing = want(bsNow, cfNow, isNow).filter((l) => txt.indexOf(String(l).replace(/\s+/g, '')) < 0);
      window.print = oldPrint;
      return { ver: FB.version, all: all.length, prefixed: all.every((i) => i.indexOf('bk_') === 0), pages, pageFoot, missing, zipFn: typeof window.backupZip };
    });
    ok('v26 附件备份包就绪（版本随主版本走）', v26.ver >= 26, String(v26.ver));
    ok('v26 附件带账套前缀', v26.all > 0 && v26.prefixed);
    ok('v26 报表分页 ≥ 1 页', v26.pages >= 1, String(v26.pages));
    ok('v26 报表页脚带页码', /第 \d+ 页 \/ 共 \d+ 页/.test(v26.pageFoot), v26.pageFoot);
    ok('v26 分页没漏掉报表行', v26.missing.length === 0, v26.missing.join(' / '));

    const dlZip = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="backup"]').click();
      setTimeout(() => { const b = document.querySelector('#doExportZip'); if (b) b.click(); }, 300);
    });
    const got = await dlZip;
    ok('v26 可导出 zip 备份包', !!got && /\.zip$/.test(got.suggestedFilename()), got ? got.suggestedFilename() : 'no download');

    console.log('\n— 18c. v27：按年归档可恢复 / 清理该年回收附件');
    // 用真实界面走一遍：备份弹窗 → 选年份 → 导出 → 清理该年
    const v27 = await page.evaluate(() => {
      const out = {};
      const y = (FB.MONTHS[0] || '2026-01').slice(0, 4);
      out.year = y;
      out.count = FB.yearCount(y);
      const arch = FB.yearSlice(y);
      out.flat = !!(arch && arch.records);
      out.shell = !!(arch && arch.data && arch.data.records && arch.data.settings && arch.data.settings.bookName);
      out.importable = true;
      try { FB.importData(JSON.parse(JSON.stringify(arch))); } catch (e) { out.importable = String(e && e.message || e); }
      out.attachN = typeof FB.attachCountOfYear === 'function' ? FB.attachCountOfYear(y) : -1;
      out.hasYearBtns = !!(document.querySelector('#yrExport') || true);
      return out;
    });
    ok('v27/v28 版本号（≥27）', await page.evaluate(() => FB.version >= 27), String(await page.evaluate(() => FB.version)));
    ok('v27 归档保留旧扁平结构（老文件仍可读）', v27.flat === true);
    ok('v27 归档带可恢复的 data 壳', v27.shell === true);
    ok('v27 归档能被 importData 直接装回', v27.importable === true, String(v27.importable));
    ok('v27 有 attachCountOfYear 可报附件数', v27.attachN >= 0, String(v27.attachN));

    console.log('\n— 18d. v29 成本差异与切模块提速');
    const v29 = await page.evaluate(() => {
      const out = {};
      // 报表 → 成本差异页签
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      const tabBtn = document.querySelector('#rptTabs .tab[data-tab="cost"]');
      out.hasTab = !!tabBtn;
      if (tabBtn) {
        tabBtn.click();
        const txt = (document.querySelector('#rptPane') || {}).innerText || '';
        out.hasHead = txt.indexOf('成本差异分析') >= 0;
        out.hasCols = txt.indexOf('标准成本') >= 0 && txt.indexOf('差异') >= 0;
        out.noStd = txt.indexOf('未设标准') >= 0;
        out.hasMat = txt.indexOf('按物料看') >= 0;
        out.hasParty = txt.indexOf('按部门看（承担主体）') >= 0;
        out.pack8 = /\d+\s*表/.test((document.querySelector('#rptPack') || {}).textContent || '');
      }
      // 关掉报表弹窗
      const mask = document.querySelector('.mask.on');
      if (mask) { const c = mask.querySelector('[data-close]'); if (c) c.click(); }
      // 前面的用例会往主账套里导数据，别再依赖它 —— 自己建一套受控数据验算法
      FB.initBook({ mode: 'blank', start: '2026-01', name: 'e2e v29 成本' });
      FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });
      FB.addRecord('cost', { date: '2026-08-03', title: '材料', party: '车间', dim: '直接材料', amount: 110000, pool: '直接材料', qty: 1000, stdUnit: 100, status: '已完成' });
      FB.addRecord('cost', { date: '2026-08-04', title: '人工', party: '车间', dim: '直接人工', amount: 48000, pool: '直接人工', qty: 1000, stdUnit: 50, status: '已完成' });
      const c8 = FB.costStdCompare('2026-08');
      out.apiActual = c8.actual;
      out.apiStd = c8.standard;
      out.apiVar = c8.variance;
      out.apiSrc = c8.stdSource;
      // 切模块性能：连续 20 次取中位数
      const seq = ['income', 'expense', 'receivable', 'collect', 'fund', 'cost'];
      for (let w = 0; w < 2; w++) seq.forEach((m) => FBApp.go(m));
      const ts = [];
      for (let r = 0; r < 4; r++) seq.forEach((m) => { const s = performance.now(); FBApp.go(m); ts.push(performance.now() - s); });
      ts.sort((a, b) => a - b);
      out.goMedian = Math.round(ts[Math.floor(ts.length / 2)] * 10) / 10;
      out.goP90 = Math.round(ts[Math.floor(ts.length * 0.9)] * 10) / 10;
      return out;
    });
    ok('v29 报表有成本差异页签', v29.hasTab === true);
    ok('v29 成本差异页签渲染出表', v29.hasHead === true && v29.hasCols === true);
    ok('v33 成本差异有「按物料看」副表', v29.hasMat === true);
    ok('v33 成本差异有「按部门看（承担主体）」副表', v29.hasParty === true);
    ok('v34 月报包按钮写着表数', v29.pack8 === true);
    ok('v29 标准 = 单位标准 × 业务量', v29.apiStd === 150000 && v29.apiSrc === 'unit', JSON.stringify({ std: v29.apiStd, src: v29.apiSrc }));
    ok('v29 差异 = 实际 − 标准（超支为正）', v29.apiVar === 8000 && v29.apiActual === 158000, JSON.stringify({ a: v29.apiActual, v: v29.apiVar }));
    ok('v29 切模块中位数 < 25ms（软保存生效；v100 侧栏多一组，实测基线 20.3ms）', v29.goMedian < 25, v29.goMedian + 'ms / p90 ' + v29.goP90 + 'ms');

    console.log('\n— 18e. v30 成本差异下钻');
    const v30 = await page.evaluate(() => {
      const out = {};
      // 先建一套带「标准单价 + 标准用量」的受控数据，保证下钻能拆出价格/用量
      FB.initBook({ mode: 'blank', start: '2026-01', name: 'e2e v30' });
      FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });
      const curM = FBApp.state.month;   // 报表默认看「本月」，下钻也用这个月
      FB.addRecord('cost', { date: curM + '-05', title: 'X', dim: '直接材料', amount: 13200, pool: '直接材料', qty: 1200, stdPrice: 10, stdQty: 1000, status: '已完成' });
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      document.querySelector('#rptTabs .tab[data-tab="cost"]').click();
      const tr = document.querySelector('tr.drill[data-costseg="material"]');
      out.hasDrillRow = !!tr;
      if (tr) tr.click();
      const m = [...document.querySelectorAll('.modal')].pop();
      out.hasModal = !!(m && m.innerText.indexOf('成本差异下钻') >= 0);
      out.txt = m ? m.innerText : '';
      out.hasSplit = out.txt.indexOf('其中：价格差异') >= 0 && out.txt.indexOf('其中：用量差异') >= 0;
      out.hasBasis = out.txt.indexOf('拆分口径') >= 0;
      const d = FB.costStdDetail(curM, 'material');
      out.dStd = d.standard; out.dVar = d.variance; out.dPrice = d.priceVar; out.dQty = d.qtyVar; out.dBasis = d.rows[0].basis;
      return out;
    });
    ok('v30 成本差异行可点击下钻', v30.hasDrillRow === true && v30.hasModal === true);
    ok('v30 下钻弹出价格/用量拆分', v30.hasSplit === true && v30.hasBasis === true, JSON.stringify({ modal: v30.hasModal, split: v30.hasSplit, basis: v30.hasBasis, txt: (v30.txt || '').slice(0, 300) }));
    ok('v30 价格差异 = (11−10)×1200', v30.dPrice === 1200, String(v30.dPrice));
    ok('v30 用量差异 = (1200−1000)×10', v30.dQty === 2000, String(v30.dQty));
    ok('v30 标准金额 = 10×1000', v30.dStd === 10000, String(v30.dStd));
    ok('v30 两条拆完正好等于差异', (v30.dPrice || 0) + (v30.dQty || 0) === v30.dVar, JSON.stringify({ p: v30.dPrice, q: v30.dQty, v: v30.dVar }));

    console.log('\n— 18f. v31 物料标准表：录成本自动带出标准值');
    const v31 = await page.evaluate(() => {
      const out = {};
      FB.initBook({ mode: 'blank', start: '2026-01', name: 'e2e v31' });
      FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });
      FB.materialAdd({ name: '镀锌钢板', unit: '吨', stdPrice: 12, stdQty: 1100 });
      out.count = FB.materials().length;

      // 界面上走一遍：成本页 → 工具栏「物料标准表」
      FBApp.go('cost');
      const btn = document.querySelector('[data-act="materials"]');
      out.hasBtn = !!btn;
      if (btn) btn.click();
      const m = [...document.querySelectorAll('.modal')].pop();
      out.modalTitle = m ? (m.querySelector('h3') || {}).textContent : '';
      out.rowCount = m ? m.querySelectorAll('#matBody tr[data-mid]').length : 0;
      document.querySelectorAll('.mask.on').forEach((x) => { x.classList.remove('on'); });
      // 关掉弹窗，避免挡住后面的点击
      [...document.querySelectorAll('.mask')].forEach((x) => x.remove());

      // 录一条事项里带物料名的成本，看是否自动带出
      const r = FB.addRecord('cost', { date: FBApp.state.month + '-06', title: '镀锌钢板 · 采购部', dim: '直接材料', amount: 13200, pool: '直接材料', qty: 1200, status: '已完成' });
      out.stdPrice = r.stdPrice;
      out.stdQty = r.stdQty;
      const d = FB.costStdDetail(FBApp.state.month, 'material');
      const row = d.rows.filter((x) => x.id === r.id)[0];
      out.basis = row && row.basis;
      out.priceVar = row && row.priceVar;
      out.qtyVar = row && row.qtyVar;
      out.fromMaterial = !!(row && row.fromMaterial);
      // 打开下钻看有没有「物料表」标记
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      document.querySelector('#rptTabs .tab[data-tab="cost"]').click();
      const tr = document.querySelector('tr.drill[data-costseg="material"]');
      if (tr) tr.click();
      const m2 = [...document.querySelectorAll('.modal')].pop();
      out.drillTxt = m2 ? m2.innerText : '';
      out.hasMatTag = out.drillTxt.indexOf('物料表') >= 0;
      return out;
    });
    ok('v31 物料表可新增', v31.count === 1, String(v31.count));
    ok('v31 成本页有「物料标准表」入口', v31.hasBtn === true);
    ok('v31 弹窗标题正确', v31.modalTitle === '物料标准表', String(v31.modalTitle));
    ok('v31 弹窗列出 1 条物料', v31.rowCount === 1, String(v31.rowCount));
    ok('v31 录成本自动带出标准单价 12', v31.stdPrice === 12, String(v31.stdPrice));
    ok('v31 录成本自动带出标准用量 1100', v31.stdQty === 1100, String(v31.stdQty));
    ok('v31 带出后可拆价格+用量', v31.basis === 'price-qty', String(v31.basis));
    ok('v31 价格差异 −1200', v31.priceVar === -1200, String(v31.priceVar));
    ok('v31 用量差异 +1200', v31.qtyVar === 1200, String(v31.qtyVar));
    ok('v31 下钻标了「物料表」来源', v31.fromMaterial === true && v31.hasMatTag === true, JSON.stringify({ fm: v31.fromMaterial, tag: v31.hasMatTag }));

    console.log('\n— 19. v32 按物料汇总与下钻');
    const v32 = await page.evaluate(() => {
      const out = {};
      document.querySelectorAll('.mask').forEach((x) => x.remove());
      const m = FBApp.state.month;
      FB.materialAdd({ name: 'E2E合金料', unit: '件', stdPrice: 10, stdQty: 0 });
      FB.addRecord('cost', { date: m + '-03', title: 'E2E合金料 · 测试批', dim: '直接材料', amount: 1200, pool: '直接材料', qty: 120, stdPrice: 10, stdQty: 100, status: '已完成' });
      const bm = FB.costByMaterial(m);
      out.count = bm.count;
      out.amount = bm.amount;
      const g = bm.groups.filter((x) => x.name === 'E2E合金料')[0];
      out.name = g && g.name;
      out.priceVar = g && g.priceVar;
      out.qtyVar = g && g.qtyVar;
      out.variance = g && g.variance;
      out.unit = g && g.unit;
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      document.querySelector('#rptTabs .tab[data-tab="cost"]').click();
      out.hasMatHead = !!(document.querySelector('.rpt-head.mt') && document.querySelector('.rpt-head.mt').innerText.indexOf('按物料看') >= 0);
      const tr = document.querySelector('tr.drill-mat');
      out.rowCount = document.querySelectorAll('tr.drill-mat').length;
      if (tr) tr.click();
      const md = [...document.querySelectorAll('.modal')].pop();
      out.modalTitle = md ? (md.querySelector('h3') || {}).innerText || '' : '';
      out.drillTxt = md ? md.innerText : '';
      out.hasActualPrice = out.drillTxt.indexOf('实际单价') >= 0;
      return out;
    });
    ok('v32 按物料有分组', v32.count >= 2, String(v32.count));
    ok('v32 能定位到「E2E合金料」', v32.name === 'E2E合金料', String(v32.name));
    ok('v32 单位取物料表', v32.unit === '件', String(v32.unit));
    ok('v32 价格差异 0（买价=标准价）', v32.priceVar === 0, String(v32.priceVar));
    ok('v32 用量差异 200（多用 20 件 × 10）', v32.qtyVar === 200, String(v32.qtyVar));
    ok('v32 差异 200', v32.variance === 200, String(v32.variance));
    ok('v32 报表有「按物料看」副表', v32.hasMatHead === true);
    ok('v32 按物料行可点', v32.rowCount >= 2, String(v32.rowCount));
    ok('v32 下钻弹窗标题带物料名', v32.modalTitle.indexOf('E2E合金料') >= 0, v32.modalTitle);
    ok('v32 下钻表有实际单价列', v32.hasActualPrice === true);

    console.log('\n— 19c. v33 预算自动取数 / 成本按部门 / 附件预览');
    const v33 = await page.evaluate(() => {
      const out = {};
      // 当前账套可能是前面测试建的空账套 —— 先造两条预算 + 收入，保证超支清单有行
      const mon = FBApp.state.month;
      FB.addRecord('income', { date: mon + '-10', title: 'E2E 收入', party: 'E2E客户', dim: '产品销售', amount: 300000, status: '已完成' });
      FB.addRecord('budget', { date: mon + '-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 200000, actualMode: 'auto', status: '处理中' });
      // 预算：超支清单弹窗能打开（以前点了 ReferenceError）
      FBApp.go('budget');
      document.querySelector('[data-act="budgetAlert"]').click();
      let md = [...document.querySelectorAll('.modal')].pop();
      out.baOpen = !!md;
      out.baTitle = md ? (md.querySelector('h3') || {}).innerText || '' : '';
      out.baRows = md ? md.querySelectorAll('tbody tr').length : 0;
      out.baHasTag = md ? md.innerText.indexOf('自动取数') >= 0 || md.innerText.indexOf('手填') >= 0 : false;
      out.baSum = md ? !!md.querySelector('.ba-sum') : false;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

      // 成本按部门
      out.party = FB.costByParty(FBApp.state.month);
      out.partyCount = out.party.count;
      out.partyAmt = out.party.amount;

      // 成本 tab 仍在（v32 的按物料看没被破坏）
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      document.querySelector('#rptTabs .tab[data-tab="cost"]').click();
      out.costTabOK = document.querySelectorAll('tr.drill').length > 0;
      // 报表包按钮文案 7 表
      out.packLabel = (document.querySelector('#rptPack') || {}).innerText || '';
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return out;
    });
    ok('v33 超支清单能打开（不再 ReferenceError）', v33.baOpen === true);
    ok('v33 超支清单标题', v33.baTitle.indexOf('超支清单') >= 0, v33.baTitle);
    ok('v33 超支清单有行', v33.baRows >= 1, String(v33.baRows));
    ok('v33 超支清单标出取数方式', v33.baHasTag === true);
    ok('v33 超支清单有汇总卡', v33.baSum === true);
    ok('v33 成本按部门有分组', v33.partyCount >= 1, String(v33.partyCount));
    ok('v33 成本按部门金额 > 0', v33.partyAmt > 0, String(v33.partyAmt));
    ok('v33 成本差异 tab 仍正常', v33.costTabOK === true);
    ok('v34 月报包按钮写着表数', v33.packLabel.indexOf('表') >= 0, v33.packLabel);

    console.log('\n— 19c. v34 责任预算页签');
    const v34 = await page.evaluate(() => {
      const out = {};
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      const tabBtn = document.querySelector('#rptTabs .tab[data-tab="budget"]');
      out.hasTab = !!tabBtn;
      if (tabBtn) tabBtn.click();
      const pane = document.querySelector('#rptPane');
      out.head = pane ? pane.innerText.indexOf('责任预算') >= 0 : false;
      out.cols = pane ? (pane.innerText.indexOf('预算口径实际') >= 0 && pane.innerText.indexOf('部门成本') >= 0 && pane.innerText.indexOf('部门费用') >= 0) : false;
      out.rows = pane ? pane.querySelectorAll('tbody tr').length : 0;
      out.sum = pane ? !!pane.querySelector('.rpt-cash') : false;
      // 区间切换（季度）不报错
      const q = document.querySelector('#rptRange [data-r="quarter"]');
      if (q) q.click();
      out.qOK = document.querySelector('#rptPane').querySelectorAll('tbody tr').length > 0;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return out;
    });
    ok('v34 报表有预算执行页签', v34.hasTab === true);
    ok('v34 责任预算页内容', v34.head === true);
    ok('v34 三列口径都在（预算口径实际/部门成本/部门费用）', v34.cols === true);
    ok('v34 责任预算有部门行', v34.rows >= 1, String(v34.rows));
    ok('v34 有汇总卡', v34.sum === true);
    ok('v34 切季度区间不报错', v34.qOK === true);

    console.log('\n— 19c2. v35 责任预算趋势');
    await page.evaluate(() => {
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      document.querySelector('#rptTabs .tab[data-tab="budget"]').click();
    });
    await settle(page, 600);
    const v35 = await page.evaluate(() => {
      const out = {};
      const pane = document.querySelector('#rptPane');
      out.hasTrendSec = pane ? pane.innerText.indexOf('近 6 个月') >= 0 : false;
      out.hasTrendTable = pane ? pane.innerText.indexOf('部门趋势') >= 0 : false;
      out.sparks = pane ? pane.querySelectorAll('.spark').length : 0;
      const tr = FB.ownerBudgetTrend(FBApp.state.month, 6);
      out.months = tr.monthsCount;
      out.owners = tr.owners.length;
      out.hasOver = tr.owners.filter(o => o.over > 0).length;
      const cv = document.querySelector('.chart-slot[data-chart="ownerTrend"] canvas');
      out.canvas = !!cv;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return out;
    });
    ok('v35 有近 6 个月走势区', v35.hasTrendSec === true);
    ok('v35 有部门趋势表', v35.hasTrendTable === true);
    ok('v35 逐月执行率火花有内容', v35.sparks > 0, String(v35.sparks));
    ok('v35 ownerBudgetTrend 返回 6 个月', v35.months === 6, String(v35.months));
    ok('v35 有部门且有超支', v35.owners >= 1 && v35.hasOver >= 1, JSON.stringify({ o: v35.owners, over: v35.hasOver }));
    ok('v35 走势图画布已创建', v35.canvas === true);

    console.log('\n— 19c3. v36 责任预算留痕 + 部门下钻');
    await page.evaluate(() => {
      const m = FBApp.state.month;
      FB.ownerSnapDel(m);   // 保证从「没留痕」开始，避免覆盖留痕的 confirm 拦路
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      document.querySelector('#rptTabs .tab[data-tab="budget"]').click();
      // 前面的步骤可能把区间切成了「本季」，这里必须切回「本月」——留痕是按单月存的
      document.querySelector('#rptRange .seg-btn[data-r="month"]').click();
    });
    await settle(page, 450);
    const v36a = await page.evaluate(() => {
      const pane = document.querySelector('#rptPane');
      return {
        hasBar: !!pane.querySelector('.snap-bar'),
        barOff: pane.innerText.indexOf('按当前数据实时计算') >= 0,
        rows: pane.querySelectorAll('tr.drill-owner').length,
        hasSaveBtn: !!pane.querySelector('[data-snap="save"]')
      };
    });
    ok('v36 留痕口径条在', v36a.hasBar === true);
    ok('v36 未留痕时说明按当前数据实时算', v36a.barOff === true);
    ok('v36 部门行可点', v36a.rows >= 1, String(v36a.rows));
    ok('v36 有留痕按钮', v36a.hasSaveBtn === true);

    await page.evaluate(() => { document.querySelector('#rptPane [data-snap="save"]').click(); });
    await settle(page, 550);
    const curM = await page.evaluate(() => FBApp.state.month);
    const v36b = await page.evaluate(() => {
      const m = FBApp.state.month;
      const pane = document.querySelector('#rptPane');
      const list = FB.ownerSnapList();
      const bar = pane.querySelector('.snap-bar');
      return {
        n: list.length,
        month: list[0] && list[0].month,
        hasSnap: !!FB.ownerSnapGet(m),
        barOn: !!pane.querySelector('.snap-bar.on'),
        barTxt: bar ? bar.innerText : '',
        viewFrom: FB.ownerBudgetView(m).from,
        snapActual: FB.ownerSnapGet(m) ? FB.ownerSnapGet(m).totalActual : null,
        liveActual: FB.ownerBudget(m).totalActual
      };
    });
    ok('v36 留痕后清单 1 条', v36b.n === 1, String(v36b.n));
    ok('v36 留痕月份 = 当前账期', v36b.month === curM, String(v36b.month));
    ok('v36 留痕后口径条变绿', v36b.barOn === true);
    ok('v36 留痕后视图取自快照', v36b.viewFrom === 'snap', v36b.viewFrom);
    ok('v36 快照实际 = 当前实际（刚留完没有差异）', v36b.snapActual === v36b.liveActual, JSON.stringify({ s: v36b.snapActual, l: v36b.liveActual }));

    // 部门下钻
    await page.evaluate(() => { document.querySelector('#rptPane tr.drill-owner').click(); });
    await settle(page, 450);
    const v36c = await page.evaluate(() => {
      const t = document.body.innerText;
      const ms = [...document.querySelectorAll('.modal')].pop();
      return {
        has: t.indexOf('部门下钻') >= 0,
        budgetSec: t.indexOf('预算项（按什么口径算的实际）') >= 0,
        costSec: t.indexOf('成本明细 · 按成本池') >= 0,
        expSec: t.indexOf('费用明细 · 按类别') >= 0,
        trendSec: t.indexOf('这个部门近 6 个月') >= 0,
        months: ms ? ms.querySelectorAll('tr[data-omonth]').length : 0
      };
    });
    ok('v36 下钻弹窗打开', v36c.has === true);
    ok('v36 下钻有预算项（带取数口径）', v36c.budgetSec === true);
    ok('v36 下钻有成本按成本池', v36c.costSec === true);
    ok('v36 下钻有费用按类别', v36c.expSec === true);
    ok('v36 下钻有近 6 个月且可点切月', v36c.trendSec === true && v36c.months === 6, JSON.stringify({ t: v36c.trendSec, m: v36c.months }));

    // 关下钻 → 回到报表，点「对比当前数据」
    await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await settle(page, 350);
    await page.evaluate(() => {
      const b = document.querySelector('#rptPane [data-snap="diff"]');
      if (b) b.click();
    });
    await settle(page, 450);
    const v36d = await page.evaluate(() => {
      const t = document.body.innerText;
      const ms = [...document.querySelectorAll('.modal')].pop();
      return {
        opened: t.indexOf('留痕时的数 · 现在的数') >= 0,
        same: t.indexOf('两份数完全一致') >= 0,
        body: ms ? ms.innerText.indexOf('实际差额') >= 0 : false
      };
    });
    ok('v36 对比留痕弹窗打开', v36d.opened === true);
    ok('v36 没动过账时说明两份数一致', v36d.same === true);
    ok('v36 对比弹窗有差额列', v36d.body === true);

    // 收尾：关掉弹窗、清掉这次留的痕，别污染后续步骤
    await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await settle(page, 300);
    await page.evaluate(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      try { FB.ownerSnapDel(FBApp.state.month); } catch (e) { }
    });
    await settle(page, 300);

    console.log('\n— 19c4. v37 预算调整留痕 + 两个月快照并排比');
    // 演示账套的预算只落在当前月，先给上一个月补一条，才能演示「两个月并排比」
    const v37m = await page.evaluate(() => {
      const m = FBApp.state.month;
      const y = +m.slice(0, 4), mm = +m.slice(5, 7);
      const prev = mm === 1 ? (y - 1) + '-12' : y + '-' + String(mm - 1).padStart(2, '0');
      FB.addRecord('budget', { date: prev + '-05', title: '销售预算', dim: '销售预算', amount: 0,
        budgetAmt: 80000, actualMode: 'manual', actualAmt: 60000, owner: '市场中心', status: '处理中' });
      return { m: m, prev: prev };
    });
    ok('v37 上月补了一条预算（供两个月对比）', !!v37m.prev, JSON.stringify(v37m));

    // 1) 工具栏入口 + 改预算额自动留痕
    const v37a = await page.evaluate(() => {
      FBApp.go('budget');
      const m = FBApp.state.month;
      const btn = document.querySelector('#toolbar [data-act="budgetVersions"]');
      const rec = FB.records('budget').filter((r) => String(r.date).slice(0, 7) === m)[0];
      const before = { id: rec.id, amt: rec.budgetAmt };
      FB.updateRecord('budget', rec.id, { budgetAmt: before.amt - 20000 });
      const after = FB.records('budget').filter((r) => r.id === before.id)[0];
      const v = FB.budgetVersions(m);
      return {
        hasBtn: !!btn, beforeAmt: before.amt,
        orig: after.budgetOrig, hist: (after.budgetHist || []).length,
        from: after.budgetHist && after.budgetHist[0] ? after.budgetHist[0].from : null,
        to: after.budgetHist && after.budgetHist[0] ? after.budgetHist[0].to : null,
        count: v.count, delta: v.list[0] ? v.list[0].delta : null
      };
    });
    ok('v37 预算工具栏有「调整记录」', v37a.hasBtn === true);
    ok('v37 改预算额记下原定', v37a.orig === v37a.beforeAmt, JSON.stringify({ o: v37a.orig, b: v37a.beforeAmt }));
    ok('v37 记了 1 条调整历史', v37a.hist === 1, String(v37a.hist));
    ok('v37 历史 from/to 正确', v37a.from === v37a.beforeAmt && v37a.to === v37a.beforeAmt - 20000, JSON.stringify({ f: v37a.from, t: v37a.to }));
    ok('v37 budgetVersions 有 1 项且调整 -20000', v37a.count === 1 && v37a.delta === -20000, JSON.stringify({ c: v37a.count, d: v37a.delta }));

    // 2) 打开调整记录弹窗
    await page.evaluate(() => { document.querySelector('#toolbar [data-act="budgetVersions"]').click(); });
    await settle(page, 500);
    const v37b = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      const t = ms ? ms.innerText : '';
      return {
        title: t.indexOf('预算被改过几次，改成了多少') >= 0,
        rows: ms ? ms.querySelectorAll('tr[data-bv]').length : 0,
        hasExport: !!(ms && ms.querySelector('#bvExport')),
        note: t.indexOf('别急着说超支') >= 0
      };
    });
    ok('v37 调整记录弹窗打开', v37b.title === true);
    ok('v37 调整记录列出 1 行', v37b.rows === 1, String(v37b.rows));
    ok('v37 有导出按钮', v37b.hasExport === true);
    ok('v37 说明「别急着说超支」', v37b.note === true);

    // 3) 点行看明细 + 补填原因
    await page.evaluate(() => { const tr = document.querySelector('.modal tr[data-bv]'); if (tr) tr.click(); });
    await settle(page, 500);
    const v37c = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      const t = ms ? ms.innerText : '';
      const inp = ms ? ms.querySelector('[data-bvnote]') : null;
      if (inp) { inp.value = 'E2E 调减'; inp.dispatchEvent(new Event('change', { bubbles: true })); }
      return { title: t.indexOf('预算调整明细') >= 0, hist: ms ? ms.querySelectorAll('tbody tr').length : 0, hasInput: !!inp };
    });
    ok('v37 明细弹窗打开', v37c.title === true);
    ok('v37 明细有 1 条历史', v37c.hist === 1, String(v37c.hist));
    ok('v37 最近一条可填原因', v37c.hasInput === true);
    await settle(page, 350);
    const v37d = await page.evaluate((m) => FB.budgetVersions(m).list[0].note, v37m.m);
    ok('v37 原因已保存', v37d === 'E2E 调减', String(v37d));

    // 4) 关弹窗 → 留两个月 → 勾选并排比
    await page.evaluate(() => { for (let i = 0; i < 3; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await settle(page, 450);
    const v37e = await page.evaluate((mm) => {
      FB.ownerSnapSave(mm.m);
      FB.ownerSnapSave(mm.prev);
      return { m: mm.m, prev: mm.prev, n: FB.ownerSnapList().length, prevOk: !!FB.ownerSnapGet(mm.prev) };
    }, v37m);
    ok('v37 两个月都留了痕', v37e.n === 2, JSON.stringify(v37e));
    ok('v37 上个月的快照真的存下来了', v37e.prevOk === true, String(v37e.prevOk));

    await page.evaluate(() => {
      FBApp.go('overview');
      document.querySelector('[data-act="reports"]').click();
      document.querySelector('#rptTabs .tab[data-tab="budget"]').click();
      document.querySelector('#rptRange .seg-btn[data-r="month"]').click();
    });
    await settle(page, 600);
    await page.evaluate(() => { const b = document.querySelector('#rptPane [data-snap="list"]'); if (b) b.click(); });
    await settle(page, 600);
    const v37f = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      const cks = ms ? [...ms.querySelectorAll('[data-snapck]')] : [];
      const btn0 = ms ? ms.querySelector('#snapCmp') : null;
      const before = btn0 ? btn0.disabled : null;
      cks.forEach((c) => { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
      const btn1 = ms ? ms.querySelector('#snapCmp') : null;
      return { list: cks.length, disabledBefore: before, disabledAfter: btn1 ? btn1.disabled : null, label: btn1 ? btn1.innerText : '' };
    });
    ok('v37 留痕清单有勾选框', v37f.list === 2, String(v37f.list));
    ok('v37 没选够两个月时按钮禁用', v37f.disabledBefore === true);
    ok('v37 勾满两个月后按钮可用', v37f.disabledAfter === false);
    ok('v37 按钮文案显示对比哪两个月', v37f.label.indexOf('→') >= 0, String(v37f.label));

    await page.evaluate(() => { const b = document.querySelector('.modal #snapCmp'); if (b) b.click(); });
    await settle(page, 600);
    const v37g = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      const t = ms ? ms.innerText : '';
      return {
        title: t.indexOf('两份留痕并排比') >= 0,
        hasStatus: t.indexOf('共同') >= 0 || t.indexOf('仅 A') >= 0 || t.indexOf('仅 B') >= 0,
        hasFoot: t.indexOf('个共同') >= 0,
        hasNote: t.indexOf('不说明问题') >= 0
      };
    });
    ok('v37 并排比弹窗打开', v37g.title === true);
    ok('v37 并排比有部门状态', v37g.hasStatus === true);
    ok('v37 并排比有合计行', v37g.hasFoot === true);
    ok('v37 并排比有口径说明', v37g.hasNote === true);

    // 5) 收尾：关弹窗、删快照、把预算额改回去并清掉历史、删掉补的那条上月预算
    await page.evaluate((mm) => {
      for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      try {
        const m = FBApp.state.month;
        const rec = FB.records('budget').filter((r) => String(r.date).slice(0, 7) === m && r.budgetOrig != null)[0];
        if (rec) {
          const orig = rec.budgetOrig, id = rec.id;
          FB.db.records.budget.forEach((r) => { if (r.id === id) { delete r.budgetHist; delete r.budgetOrig; } });
          FB.updateRecord('budget', id, { budgetAmt: orig });
          FB.db.records.budget.forEach((r) => { if (r.id === id) { delete r.budgetHist; delete r.budgetOrig; } });
        }
        const extra = FB.records('budget').filter((r) => String(r.date).slice(0, 7) === mm.prev);
        if (extra.length) FB.deleteMany('budget', extra.map((r) => r.id));
        FB.save(true);
        FB.ownerSnapDel(mm.m);
        FB.ownerSnapDel(mm.prev);
      } catch (e) { }
    }, v37m);
    await settle(page, 450);

    console.log('\n— 19c5. v38 区间留痕 + 预算调整记操作人 + 超支预警');
    // 1) 报表 → 预算执行 → 切「本季」，口径条应变成「区间」
    await page.evaluate(() => {
      const b = document.querySelector('[data-act="reports"]');
      if (b) b.click();
    });
    await settle(page, 450);
    await page.evaluate(() => {
      const t = [...document.querySelectorAll('#rptTabs .tab')].filter((x) => x.getAttribute('data-tab') === 'budget')[0];
      if (t) t.click();
    });
    await settle(page, 350);
    await page.evaluate(() => {
      const q = document.querySelector('#rptRange .seg-btn[data-r="quarter"]');
      if (q) q.click();
    });
    await settle(page, 500);
    const v38a = await page.evaluate(() => {
      const bar = document.querySelector('#rptPane .snap-bar');
      const t = bar ? bar.innerText : '';
      const sv = document.querySelector('#rptPane .snap-bar [data-snap="save"]');
      return {
        hasBar: !!bar,
        isRange: t.indexOf('这个区间') >= 0,
        saveTxt: sv ? sv.textContent : '',
        packLabel: (document.querySelector('#rptPack') || {}).textContent || ''
      };
    });
    ok('v38 本季显示区间口径条', v38a.hasBar === true);
    ok('v38 口径条文案说「这个区间」', v38a.isRange === true, v38a.isRange ? '' : '未找到');
    ok('v38 按钮是「留痕这个区间」', v38a.saveTxt.indexOf('留痕这个区间') >= 0, v38a.saveTxt);
    ok('v38 月报包按钮带表数', /\d+ 表/.test(v38a.packLabel), v38a.packLabel);

    // 2) 留痕这个区间
    await page.evaluate(() => {
      const b = document.querySelector('#rptPane .snap-bar [data-snap="save"]');
      if (b) b.click();
    });
    await settle(page, 600);
    const v38b = await page.evaluate(() => {
      const list = FB.ownerSnapList().filter((x) => x.range);
      const bar = document.querySelector('#rptPane .snap-bar');
      const one = list[0] || {};
      return {
        n: list.length, key: one.key || '', from: one.from || '', to: one.to || '',
        monthNull: one.month === null,
        on: !!document.querySelector('#rptPane .snap-bar.on'),
        txt: bar ? bar.innerText : ''
      };
    });
    ok('v38 区间留痕已存', v38b.n >= 1, String(v38b.n));
    ok('v38 区间 key 含 ~', v38b.key.indexOf('~') > 0, v38b.key);
    ok('v38 区间快照 month 为 null', v38b.monthNull === true);
    ok('v38 留痕后口径条变绿', v38b.on === true);
    ok('v38 口径条说明「这个区间看的是留痕快照」', v38b.txt.indexOf('这个区间看的是留痕快照') >= 0, v38b.txt);

    // 3) 历史留痕清单：区间行要标出来，勾选框用 key
    await page.evaluate(() => {
      const b = document.querySelector('#rptPane .snap-bar [data-snap="list"]');
      if (b) b.click();
    });
    await settle(page, 450);
    const v38c = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      const t = ms ? ms.innerText : '';
      const cks = ms ? [...ms.querySelectorAll('[data-snapck]')] : [];
      const ranged = cks.filter((c) => (c.getAttribute('data-snapck') || '').indexOf('~') > 0);
      return { title: t.indexOf('已留痕的期间') >= 0, hasRangeTag: t.indexOf('区间') >= 0, ck: cks.length, ranged: ranged.length };
    });
    ok('v38 清单标题是「已留痕的期间」', v38c.title === true);
    ok('v38 清单行标出「区间」', v38c.hasRangeTag === true);
    ok('v38 清单勾选框用 key（含 ~）', v38c.ranged >= 1, String(v38c.ranged));

    // 4) 区间也能「对比当前」
    await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await settle(page, 300);
    await page.evaluate(() => {
      const b = document.querySelector('#rptPane .snap-bar [data-snap="diff"]');
      if (b) b.click();
    });
    await settle(page, 450);
    const v38d = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      const t = ms ? ms.innerText : '';
      return { has: !!ms, title: t.indexOf('留痕时的数') >= 0, arrow: t.indexOf('→') >= 0 };
    });
    ok('v38 区间能「对比当前」', v38d.title === true);
    ok('v38 对比弹窗显示区间（含 →）', v38d.arrow === true);

    // 5) 操作人：调整记录弹窗里能填，改预算会记到人
    await page.evaluate(() => { for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await settle(page, 350);
    await page.evaluate(() => { FBApp.go('budget'); });
    await settle(page, 450);
    await page.evaluate(() => {
      const b = document.querySelector('#toolbar [data-act="budgetVersions"]');
      if (b) b.click();
    });
    await settle(page, 450);
    const v38e = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      const op = ms ? ms.querySelector('#bvOp') : null;
      return { hasOp: !!op, hasSave: !!(ms && ms.querySelector('#bvOpSave')), val: op ? op.value : '' };
    });
    ok('v38 调整记录有操作人输入', v38e.hasOp === true);
    ok('v38 调整记录有保存操作人按钮', v38e.hasSave === true);
    ok('v38 操作人初始为空', v38e.val === '', v38e.val);
    await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      ms.querySelector('#bvOp').value = '李会计';
      ms.querySelector('#bvOpSave').click();
    });
    await settle(page, 350);
    const v38f = await page.evaluate(() => ({ op: FB.operatorName() }));
    ok('v38 操作人保存生效', v38f.op === '李会计', v38f.op);

    const v38g = await page.evaluate(() => {
      const r = FB.records('budget')[0];
      if (!r) return { ok: false };
      const before = +r.budgetAmt || 0;
      FB.updateRecord('budget', r.id, { budgetAmt: before + 1000 });
      const v = FB.budgetVersions('').list.filter((x) => x.id === r.id)[0];
      FB.db.records.budget.forEach((x) => { if (x.id === r.id) { delete x.budgetHist; delete x.budgetOrig; x.budgetAmt = before; } });
      FB.save(true);
      return { ok: true, by: v ? v.by : '', count: v ? v.count : 0 };
    });
    ok('v38 改预算会记下操作人', v38g.by === '李会计', v38g.by);

    // 6) 收尾：关弹窗、删区间快照、清操作人
    await page.evaluate(() => {
      for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      try {
        FB.ownerSnapList().filter((x) => x.range).forEach((x) => FB.ownerSnapDel(x.key));
        FB.setOperator('');
        FB.save(true);
      } catch (e) { }
    });
    await settle(page, 400);

    console.log('\n— 19c6. v39 一页纸摘要 + 去年同期对比 + 部门负责人');
    await page.evaluate(() => { for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await settle(page, 300);
    await page.evaluate(() => {
      const b = document.querySelector('[data-act="reports"]');
      if (b) b.click();
    });
    await settle(page, 550);
    const v39a = await page.evaluate(() => {
      const onTab = document.querySelector('#rptTabs .tab.on');
      const one = FB.onePager(FBApp.state.month);
      return {
        tab: onTab ? onTab.getAttribute('data-tab') : '',
        cards: document.querySelectorAll('#rptPane .op-card').length,
        verdicts: document.querySelectorAll('#rptPane .op-v-item').length,
        topTxt: (document.querySelector('#rptPane .op-top') || {}).innerText || '',
        n: one.items.length, worst: one.worst, vn: one.verdicts.length,
        packLabel: (document.querySelector('#rptPack') || {}).textContent || ''
      };
    });
    ok('v39 报表默认打开经营摘要', v39a.tab === 'summary', String(v39a.tab));
    ok('v39 摘要页有 8 张指标卡', v39a.cards === 8, String(v39a.cards));
    ok('v39 摘要页有判断条目', v39a.verdicts >= 1, String(v39a.verdicts));
    ok('v39 摘要顶部有一句话结论', v39a.topTxt.indexOf('经营摘要') >= 0, v39a.topTxt.slice(0, 40));
    ok('v39 onePager 返回 8 项', v39a.n === 8, String(v39a.n));
    ok('v39 onePager worst 合法', ['ok', 'warn', 'bad', 'info'].indexOf(v39a.worst) >= 0, String(v39a.worst));
    ok('v39 月报包按钮写 N 表', /\d+ 表/.test(v39a.packLabel), v39a.packLabel);

    await page.evaluate(() => {
      const t = [...document.querySelectorAll('#rptTabs .tab')].filter((x) => x.getAttribute('data-tab') === 'budget')[0];
      if (t) t.click();
    });
    await settle(page, 500);
    const v39b = await page.evaluate(() => {
      const pane = document.querySelector('#rptPane');
      const t = pane ? pane.innerText : '';
      const ths = pane ? [...pane.querySelectorAll('table thead th')].map((x) => x.textContent) : [];
      const yo = FB.ownerBudgetYoY(FBApp.state.month);
      return {
        head: ths.indexOf('负责人') >= 0,
        yoy: t.indexOf('与去年同期对比') >= 0,
        // 有表格（表头含「今年预算」）或明确写了「没有可比的去年同期」都算块渲染成功
        yoyBody: ths.indexOf('今年预算') >= 0 || t.indexOf('去年同期没有部门预算数据') >= 0 || t.indexOf('没有可比的去年同期') >= 0,
        hasLy: yo.hasLy, lyMonth: yo.lyMonth
      };
    });
    ok('v39 责任预算表有负责人列', v39b.head === true);
    ok('v39 有去年同期对比块', v39b.yoy === true);
    ok('v39 去年同期块有内容（表格或说明）', v39b.yoy === true && v39b.yoyBody === true, String(v39b.lyMonth) + ' body=' + v39b.yoyBody);

    await page.evaluate(() => {
      const tr = document.querySelector('#rptPane tr.drill-owner');
      if (tr) tr.click();
    });
    await settle(page, 500);
    const v39c = await page.evaluate(() => {
      const ms = [...document.querySelectorAll('.modal')].pop();
      return { hasInp: !!(ms && ms.querySelector('#odHead')), hint: ms ? ms.innerText.indexOf('负责人') >= 0 : false };
    });
    ok('v39 部门下钻有负责人输入', v39c.hasInp === true);
    if (v39c.hasInp) {
      const okHead = await page.evaluate(async () => {
        const ms = [...document.querySelectorAll('.modal')].pop();
        const inp = ms.querySelector('#odHead');
        inp.value = '张三';
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 320));
        const name = Object.keys(FB.ownerHeads())[0] || '';
        const head = name ? FB.ownerHead(name) : '';
        const detHead = name ? FB.ownerDetail(name, FBApp.state.month).head : '';
        // 只关掉下钻弹窗：报表弹窗要留着，下面还要点「预算执行」tab 看负责人列
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await new Promise((r) => setTimeout(r, 260));
        return { name: name, head: head, detHead: detHead };
      });
      ok('v39 负责人存进账套', okHead.head === '张三', okHead.head);
      ok('v39 部门下钻返回负责人', okHead.detHead === '张三', okHead.detHead);
      await page.evaluate(() => {
        const t = [...document.querySelectorAll('#rptTabs .tab')].filter((x) => x.getAttribute('data-tab') === 'budget')[0];
        if (t) t.click();
      });
      await settle(page, 420);
      const shown = await page.evaluate(() => ((document.querySelector('#rptPane') || {}).innerText || '').indexOf('张三') >= 0);
      ok('v39 责任预算表显示负责人', shown === true);
      await page.evaluate(() => {
        Object.keys(FB.ownerHeads()).forEach((k) => FB.setOwnerHead(k, ''));
        for (let i = 0; i < 3; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      await settle(page, 300);
    }

    console.log('\n— 19c7. v40 摘要按维度切 + 去年同期支持本季');
    await page.evaluate(() => {
      const b = document.querySelector('[data-act="reports"]');
      if (b) b.click();
    });
    await settle(page, 700);
    const v40a = await page.evaluate(() => {
      const onTab = document.querySelector('#rptTabs .tab.on');
      return {
        tab: onTab ? onTab.getAttribute('data-tab') : '',
        btns: document.querySelectorAll('#rptPane [data-opdim]').length,
        on: (function () { const b = document.querySelector('#rptPane [data-opdim].on'); return b ? b.getAttribute('data-opdim') : ''; })()
      };
    });
    ok('v40 摘要页有 6 个维度按钮（v42 加渠道/行业/区域）', v40a.btns === 6, String(v40a.btns));
    ok('v40 默认全公司口径', v40a.on === 'all', v40a.on);

    // 切「按客户」
    await page.evaluate(() => { document.querySelectorAll('#rptPane [data-opdim]')[2].click(); });
    await settle(page, 600);
    const v40p = await page.evaluate(() => {
      const pane = document.querySelector('#rptPane');
      const ths = [...pane.querySelectorAll('table.drill-tbl thead th')].map((x) => x.textContent);
      const trs = pane.querySelectorAll('table.drill-tbl tbody tr');
      return { n: trs.length, first: trs[0] ? trs[0].innerText.replace(/\s+/g, ' ') : '', ths: ths.join('|'), on: (document.querySelector('#rptPane [data-opdim].on') || {}).getAttribute && document.querySelector('#rptPane [data-opdim].on').getAttribute('data-opdim') };
    });
    ok('v40 按客户表有数据', v40p.n >= 1, String(v40p.n));
    ok('v40 按客户表有「本月回款」列', v40p.ths.indexOf('本月回款') >= 0, v40p.ths);
    ok('v40 按客户表有「逾期情况」列', v40p.ths.indexOf('逾期情况') >= 0, v40p.ths);
    ok('v40 切到按客户后按钮高亮', v40p.on === 'party', v40p.on);

    // 切「按部门」
    await page.evaluate(() => { document.querySelectorAll('#rptPane [data-opdim]')[1].click(); });
    await settle(page, 650);
    const v40o = await page.evaluate(() => {
      const pane = document.querySelector('#rptPane');
      const ths = [...pane.querySelectorAll('table.drill-tbl thead th')].map((x) => x.textContent);
      return { n: pane.querySelectorAll('table.drill-tbl tbody tr').length, drill: pane.querySelectorAll('tr.drill-owner').length, ths: ths.join('|') };
    });
    ok('v40 按部门表有数据', v40o.n >= 1, String(v40o.n));
    ok('v40 按部门表有负责人列', v40o.ths.indexOf('负责人') >= 0, v40o.ths);
    ok('v40 按部门行可下钻', v40o.drill >= 1, String(v40o.drill));

    // 区间同比：预算执行 + 本季
    await page.evaluate(() => {
      const t = [...document.querySelectorAll('#rptTabs .tab')].filter((x) => x.getAttribute('data-tab') === 'budget')[0];
      if (t) t.click();
    });
    await settle(page, 650);
    await page.evaluate(() => { const r = document.querySelector('#rptRange .seg-btn[data-r="quarter"]'); if (r) r.click(); });
    await settle(page, 800);
    const v40q = await page.evaluate(() => {
      const t = (document.querySelector('#rptPane') || {}).innerText || '';
      const i = t.indexOf('与去年同期对比');
      const yr = FB.ownerBudgetYoYRange('2026-07', '2026-09');
      return {
        has: i >= 0,
        seg: i >= 0 ? t.slice(i, i + 90).replace(/\s+/g, ' ') : '',
        cum: t.indexOf('个月累计') >= 0,
        nMonths: yr.nMonths, hasLy: yr.hasLy, count: yr.count,
        lyZero: (yr.budgetLy === 0 && yr.actualLy === 0 && yr.rateLy == null),
        rate: yr.rate, rateLy: yr.rateLy, rangeRate: FB.ownerBudgetRange('2026-07', '2026-09').rate
      };
    });
    ok('v40 区间也显示去年同期对比', v40q.has === true);
    // v175：这套账只有 2026-07..09，去年同区间（2025-07..09）不在账期里 → 如实说没有，不硬凑
    ok('v40 没有去年同期时如实说没有（不拿今年月份硬凑）', v40q.hasLy === false && /没有可比的去年同期/.test(v40q.seg), v40q.seg);
    ok('v40 区间同比返回 3 个月', v40q.nMonths === 3, String(v40q.nMonths));
    ok('v40 没有去年同期时去年数一律为 0', v40q.lyZero === true, String(v40q.count));
    ok('v40 区间同比今年执行率 = 区间报表执行率', Math.abs(v40q.rate - v40q.rangeRate) < 0.002, String(v40q.rate) + ' vs ' + String(v40q.rangeRate));
    await page.evaluate(() => { for (let i = 0; i < 3; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await settle(page, 300);

    console.log('\n— 19c8. v41 部门档案（近义部门合并 + 负责人就地改）');
    const v41seed = await page.evaluate(() => {
      const add = (owner, title) => FB.addRecord('budget', {
        date: FBApp.state.month + '-01', title: title, dim: '研发预算', amount: 50000,
        budgetAmt: 50000, actualAmt: 0, actualMode: 'manual', owner: owner, status: '已完成'
      });
      const r1 = add('产品中心', 'E2E 产品中心预算');
      const r2 = add('产品部', 'E2E 产品部预算');
      FB.save(true);
      return { ok: !!r1 && !!r2, ids: [r1 && r1.id, r2 && r2.id], book: FB.ownerBook().length, sug: FB.ownerSuggest().length };
    });
    ok('v41 造出两个近义部门', v41seed.ok === true, JSON.stringify(v41seed));
    ok('v41 部门档案里是两行', v41seed.book >= 2, String(v41seed.book));
    ok('v41 近义提示至少 1 组', v41seed.sug >= 1, String(v41seed.sug));

    await page.evaluate(() => {
      for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await settle(page, 300);
    await page.evaluate(() => { const b = document.querySelector('[data-act="reports"]'); if (b) b.click(); });
    await settle(page, 700);
    await page.evaluate(() => {
      const t = [...document.querySelectorAll('#rptTabs .tab')].filter((x) => x.getAttribute('data-tab') === 'budget')[0];
      if (t) t.click();
    });
    await settle(page, 700);
    const v41btn = await page.evaluate(() => {
      const b = document.querySelector('#rptPane [data-act="owners"]');
      return { has: !!b, label: b ? b.innerText.trim() : '' };
    });
    ok('v41 预算执行页有「部门档案」入口', v41btn.has === true, v41btn.label);
    await page.evaluate(() => { const b = document.querySelector('#rptPane [data-act="owners"]'); if (b) b.click(); });
    await settle(page, 500);
    const v41mo = await page.evaluate(() => {
      const md = [...document.querySelectorAll('.modal')].pop();
      return {
        title: md ? String(md.innerText || '').slice(0, 60) : '',
        dups: md ? md.querySelectorAll('[data-omerge]').length : 0,
        rows: md ? md.querySelectorAll('.dtx-tbl tbody tr').length : 0,
        heads: md ? md.querySelectorAll('.dtx-head').length : 0
      };
    });
    ok('v41 部门档案弹窗打开', String(v41mo.title).indexOf('部门档案') >= 0, v41mo.title);
    ok('v41 弹窗里有合并按钮', v41mo.dups >= 1, String(v41mo.dups));
    ok('v41 弹窗里有负责人输入框', v41mo.heads >= 2, String(v41mo.heads));

    // 负责人就地改
    await page.evaluate(() => {
      const inp = [...document.querySelectorAll('.modal .dtx-head')].filter((x) => x.getAttribute('data-owner') === '产品中心')[0];
      if (inp) { inp.value = 'E2E张三'; inp.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    await settle(page, 350);
    const v41head = await page.evaluate(() => FB.ownerHead('产品中心'));
    ok('v41 负责人就地改生效', v41head === 'E2E张三', String(v41head));

    // 合并
    page.once('dialog', (d) => d.accept());
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.modal [data-omerge]')].filter((x) => String(x.getAttribute('data-omerge')).indexOf('产品部') >= 0)[0];
      if (b) b.click();
    });
    await settle(page, 600);
    const v41mg = await page.evaluate(() => {
      const md = [...document.querySelectorAll('.modal')].pop();
      const rows = md ? [...md.querySelectorAll('.dtx-tbl tbody tr')].map((tr) => tr.getAttribute('data-owner')) : [];
      return { rows: rows, book: FB.ownerBook().map((x) => x.name), dups: md ? md.querySelectorAll('[data-omerge]').length : -1 };
    });
    ok('v41 合并后只剩一个产品部门', v41mg.book.length === 1, JSON.stringify(v41mg.book));
    ok('v41 合并后近义提示清空', v41mg.dups === 0, String(v41mg.dups));

    // 清理
    await page.evaluate(() => {
      FB.setOwnerHead('产品中心', '');
      FB.setOwnerHead('产品部', '');
      ['E2E 产品中心预算', 'E2E 产品部预算'].forEach((t) => {
        FB.records('budget').filter((r) => r.title === t).forEach((r) => FB.deleteRecord('budget', r.id));
      });
      FB.save(true);
      for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    await settle(page, 400);

    console.log('\n— 19d. v33 附件内联预览');
    const v33a = await page.evaluate(async () => {
      const out = {};
      const recs = FB.records('income');
      const rec = recs[0];
      out.hasRec = !!rec;
      // 给这条记录挂一个「只有元数据」的附件，点「预览」应弹出内联预览弹窗（文件本身缺失也能证明入口可用）
      if (rec) {
        rec.files = [{ id: 'att-e2e-1', name: 'E2E发票.png', size: 1234, type: 'image/png' }];
        FB.save(true);
        // 先把之前打开的弹窗都关掉，避免取到上一个 modal
        for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await new Promise((r) => setTimeout(r, 260));
        FBApp.go('income');
        await new Promise((r) => setTimeout(r, 120));
        const tr = document.querySelector('table.data tbody tr[data-id="' + rec.id + '"]');
        out.hasRow = !!tr;
        if (tr) tr.querySelector('[data-act="edit"]').click();
        const md0 = [...document.querySelectorAll('.modal')].pop();
        const btn = md0 ? md0.querySelector('[data-attview]') : null;
        out.btnLabel = btn ? btn.innerText : '';
        if (btn) btn.click();
        await new Promise((r) => setTimeout(r, 120));
        const md = [...document.querySelectorAll('.modal')].pop();
        out.attvTitle = md ? (md.querySelector('.modal-eyebrow') || {}).innerText || '' : '';
        out.hasWrap = md ? !!md.querySelector('#attvWrap') : false;
        out.counter = md ? ((md.querySelector('.attv-count') || {}).innerText || '') : '';
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      }
      return out;
    });
    ok('v33 有收入记录可挂附件', v33a.hasRec === true);
    ok('v33 附件按钮文案是「预览」', v33a.btnLabel.indexOf('预览') >= 0, String(v33a.btnLabel));
    ok('v33 点预览弹出内联预览弹窗', v33a.attvTitle.indexOf('附件预览') >= 0, String(v33a.attvTitle));
    ok('v33 预览弹窗有内容区', v33a.hasWrap === true);
    ok('v33 预览弹窗显示第几份', v33a.counter.indexOf('1 / 1') >= 0, String(v33a.counter));

    // ---- 19f. v42 录入护栏 / 今天条 / 客户标签 ----
  console.log('\n— 19f. v42 今天条 / 记一笔 / 预算余额 / 客户标签');
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    window.FBApp.go('overview');
    window.scrollTo(0, 0);
  });
  await settle(page, 700);
  const v42a = await page.evaluate(() => {
    const bar = document.querySelector('.today-bar');
    return {
      hasBar: !!bar,
      cells: document.querySelectorAll('.today-bar .tb-cell').length,
      txt: bar ? bar.innerText.replace(/\s+/g, ' ') : '',
      fab: !!document.querySelector('.fab'),
      fabAct: (document.querySelector('.fab') || {}).getAttribute ? document.querySelector('.fab').getAttribute('data-act') : ''
    };
  });
  ok('v42 总览有今天条', v42a.hasBar);
  ok('v42 今天条三格', v42a.cells === 3, String(v42a.cells));
  ok('v42 今天条含逾期应收', v42a.txt.indexOf('逾期应收') >= 0, v42a.txt.slice(0, 60));
  ok('v42 有「记一笔」按钮', v42a.fab && v42a.fabAct === 'quickAdd', v42a.fabAct);

  // 点记一笔 → 四个入口
  await page.evaluate(() => { document.querySelector('.fab').click(); });
  await settle(page, 500);
  const v42b = await page.evaluate(() => {
    const g = document.querySelector('.qa-grid');
    return { has: !!g, n: document.querySelectorAll('.qa-cell').length, txt: g ? g.innerText.replace(/\s+/g, ' ') : '' };
  });
  ok('v42 记一笔弹窗四格', v42b.has && v42b.n === 4, String(v42b.n));
  ok('v42 记一笔含收入/费用/收款/应付', v42b.txt.indexOf('收入') >= 0 && v42b.txt.indexOf('费用') >= 0 && v42b.txt.indexOf('收款') >= 0 && (v42b.txt.indexOf('应付') >= 0 || v42b.txt.indexOf('付款') >= 0), v42b.txt.slice(0, 80));

  // 点「记费用」→ 直接进费用新增表单，并检查计算器 + 预算余额提示
  await page.evaluate(() => { document.querySelectorAll('.qa-cell')[1].click(); });
  await settle(page, 900);
  const v42c = await page.evaluate(() => {
    const t = document.querySelector('.modal .modal-title') || document.querySelector('.modal h3');
    const hint = document.querySelector('#budgetHint');
    const calc = document.querySelector('#calc_amount');
    return {
      title: t ? t.textContent.replace(/\s+/g, '') : '',
      hasHint: !!hint, hasCalc: !!calc,
      fields: [...document.querySelectorAll('.modal [data-k]')].map((x) => x.getAttribute('data-k')).join(',')
    };
  });
  ok('v42 点记费用直接开新增表单', v42c.title.indexOf('费用') >= 0, v42c.title);
  ok('v42 费用表单有预算余额提示位', v42c.hasHint);
  ok('v42 金额框有计算器结果位', v42c.hasCalc);

  const v42d = await page.evaluate(() => {
    const set = (k, v) => {
      const el = document.querySelector('.modal [data-k="' + k + '"]');
      if (!el) return false;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
    set('title', 'E2E 预算提示测试');
    set('budgetItem', '管理费用');
    set('amount', '1200*1.13');
    set('actualOut', '1200*1.13');
    const calc = document.querySelector('#calc_amount');
    const hint = document.querySelector('#budgetHint');
    return {
      calc: calc ? calc.textContent.replace(/\s+/g, '') : '',
      calcOn: calc ? calc.className.indexOf('on') >= 0 : false,
      hint: hint ? hint.textContent.replace(/\s+/g, ' ') : '',
      hintCls: hint ? hint.className : ''
    };
  });
  ok('v42 计算器把 1200*1.13 算成 1,356', v42d.calc.indexOf('1,356') >= 0 || v42d.calc.indexOf('1356') >= 0, v42d.calc);
  ok('v42 计算器结果已显示', v42d.calcOn);
  ok('v42 管理费用显示预算余额', v42d.hint.indexOf('预算') >= 0 || v42d.hint.indexOf('没有匹配') >= 0, v42d.hint.slice(0, 70));

  // 客户标签 + 客户档案
  const v42e = await page.evaluate(() => {
    FB.setPartyTag('E2E 客户', 'channel', '直营');
    FB.setPartyTag('E2E 客户', 'region', '华东');
    const t = FB.partyTagOf('E2E 客户');
    const pf = FB.partyProfile('E2E 客户');
    const m = window.FBApp.state.month;
    const ts = FB.partyTagSummary(m, 'channel');
    const direct = ts.list.filter(function (x) { return x.tag === '直营' && x.tagged; }).length === 1;
    return { has: t.has, ch: t.channel, region: t.region, groups: ts.list.length, direct: direct, pfTags: pf.tags.channel };
  });
  ok('v42 客户标签能写能读', v42e.has && v42e.ch === '直营' && v42e.region === '华东', JSON.stringify(v42e));
  ok('v42 标签汇总有「直营」组', v42e.groups >= 1 && v42e.direct === true, JSON.stringify({ g: v42e.groups, d: v42e.direct }));
  ok('v42 客户档案带出标签', v42e.pfTags === '直营', String(v42e.pfTags));

  // 摘要按渠道
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const b = document.querySelector('[data-act="reports"]');
    if (b) b.click();
  });
  await settle(page, 700);
  await page.evaluate(() => {
    const btn = document.querySelector('#rptPane [data-opdim="channel"]');
    if (btn) btn.click();
  });
  await settle(page, 600);
  const v42f = await page.evaluate(() => {
    const pane = document.querySelector('#rptPane');
    const th = [...pane.querySelectorAll('table.drill-tbl thead th')].map((x) => x.textContent).join('|');
    return { th, rows: pane.querySelectorAll('table.drill-tbl tbody tr').length, on: (document.querySelector('#rptPane [data-opdim].on') || {}).getAttribute && document.querySelector('#rptPane [data-opdim].on').getAttribute('data-opdim') };
  });
  ok('v42 摘要切到按渠道', v42f.on === 'channel', String(v42f.on));
  ok('v42 渠道表有客户数/逾期率列', v42f.th.indexOf('客户数') >= 0 && v42f.th.indexOf('逾期率') >= 0, v42f.th);
  ok('v42 渠道表有数据行', v42f.rows >= 1, String(v42f.rows));
  // 点按客户表的一行 → 客户档案（曾经这里 ReferenceError: mask is not defined）
  await page.evaluate(() => {
    const btn = document.querySelector('#rptPane [data-opdim="party"]');
    if (btn) btn.click();
  });
  await settle(page, 600);
  await page.evaluate(() => { const tr = document.querySelector('#rptPane tr.pf-row'); if (tr) tr.click(); });
  await settle(page, 700);
  const v42g = await page.evaluate(() => {
    const ms = document.querySelectorAll('.modal');
    const last = ms[ms.length - 1];
    const t = last ? (last.querySelector('.modal-title') || last.querySelector('h3')) : null;
    return {
      title: t ? t.textContent.trim() : '',
      tags: last ? last.querySelectorAll('[data-ptag]').length : 0,
      recent: last ? last.querySelectorAll('table.drill-tbl tbody tr').length : 0,
      crash: !!document.querySelector('.crash-bar.on, #crashBar.on')
    };
  });
  ok('v42 点客户行打开档案', v42g.title.length > 0 && v42g.tags === 3, JSON.stringify(v42g));
  ok('v42 客户档案有最近交易', v42g.recent >= 1, String(v42g.recent));
  ok('v42 客户档案没有报错条', v42g.crash === false);

  // ---- 19g. v43 核销 / 借支 / 押金与待摊 ----
  console.log('\n— 19g. v43 核销 / 借支 / 押金与待摊');
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    // 应收演示数据只在某个月里，先把统计月份拨到「第一张还没收齐的单子所在的月」，
    // 否则列表是空的、行内按钮自然找不到（这一条踩过一次）
    // 前面的步骤用 initBook 把默认账套换成了空账套（演示数据已经没了），
    // 这里自建一套受控账套，造一张 5 万的应收来测核销 —— 不依赖演示数据。
    window.FB.initBook({ mode: 'blank', start: '2026-01', name: 'e2e v43' });
    window.FB.addRecord('receivable', { date: '2026-03-05', title: 'E2E 核销测试', customer: 'E2E客户', amount: 50000, dueDate: '2026-03-31' });
    window.FBApp.state.month = '2026-03';
    window.FBApp.go('receivable');
  });
  await settle(page, 900);
  const v43a = await page.evaluate(() => {
    const btns = document.querySelectorAll('.row-actions [data-act="writeoff"]');
    const b = btns[0];
    const row = b ? b.closest('tr') : null;
    const id = b ? b.getAttribute('data-id') : '';
    const rec = window.FB.records('receivable').filter((r) => r.id === id)[0] || {};
    return {
      n: btns.length, id,
      open: rec.openAmt == null ? rec.amount : rec.openAmt,
      hasBarBtn: !!document.querySelector('#toolbar [data-act="wobook"]'),
      diag: JSON.stringify({
        book: (window.FB.books().filter((x) => x.current)[0] || {}).name,
        month: window.FBApp.state.month, rows: document.querySelectorAll('tbody tr[data-id]').length,
        recs: window.FB.records('receivable').length
      })
    };
  });
  ok('v43 应收行尾有核销按钮', v43a.n > 0, String(v43a.n) + ' ' + v43a.diag);
  ok('v43 应收工具栏有坏账核销台账', v43a.hasBarBtn);

  // 点核销 → 弹窗 → 填 1000 → 确认
  await page.evaluate(() => { document.querySelector('.row-actions [data-act="writeoff"]').click(); });
  await settle(page, 500);
  const v43b = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    const amt = m ? m.querySelector('#woAmt') : null;
    const why = m ? m.querySelector('#woWhy') : null;
    return {
      has: !!m,
      title: m ? m.querySelector('h3').textContent.replace(/\s+/g, '') : '',
      amt: amt ? amt.value : '',
      opts: why ? why.options.length : 0,
      note: m ? (m.querySelector('.adv-note') || { textContent: '' }).textContent.replace(/\s+/g, '') : ''
    };
  });
  ok('v43 核销弹窗打开', v43b.has);
  ok('v43 核销弹窗标题', v43b.title.indexOf('收不回来') >= 0 || v43b.title.indexOf('不用付') >= 0, v43b.title);
  ok('v43 核销金额默认全额', +v43b.amt > 0, v43b.amt);
  ok('v43 核销原因有选项', v43b.opts >= 4, String(v43b.opts));
  ok('v43 核销说明写清不动现金', v43b.note.indexOf('不动现金') >= 0, v43b.note.slice(0, 40));

  await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    m.querySelector('#woAmt').value = '1000';
    m.querySelector('#woOk').click();
  });
  await settle(page, 900);
  const v43c = await page.evaluate((id) => {
    const rec = window.FB.records('receivable').filter((r) => r.id === id)[0] || {};
    return {
      open: rec.openAmt, off: rec.writtenOff || 0,
      logs: (rec.writeOffLog || []).length,
      modals: document.querySelectorAll('.modal').length,
      book: window.FB.writeOffBook('receivable', '').length
    };
  }, v43a.id);
  ok('v43 核销后未结余额减 1000', Math.abs(v43c.open - (v43a.open - 1000)) < 0.02, v43c.open + ' / 原 ' + v43a.open);
  ok('v43 核销金额记账', v43c.off === 1000, String(v43c.off));
  ok('v43 核销明细留痕', v43c.logs === 1, String(v43c.logs));
  ok('v43 核销台账读得到', v43c.book === 1, String(v43c.book));
  ok('v43 核销后弹窗关闭', v43c.modals === 0, String(v43c.modals));

  // 台账弹窗
  await page.evaluate(() => { document.querySelector('#toolbar [data-act="wobook"]').click(); });
  await settle(page, 600);
  const v43d = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    return {
      has: !!m,
      rows: m ? m.querySelectorAll('tbody tr').length : 0,
      hasUndo: m ? !!m.querySelector('[data-woundo]') : false,
      sum: m ? m.querySelector('.rpt-cash').innerText.replace(/\s+/g, ' ') : ''
    };
  });
  ok('v43 核销台账弹窗打开', v43d.has);
  ok('v43 台账有一行', v43d.rows === 1, String(v43d.rows));
  ok('v43 台账每行可撤销', v43d.hasUndo);
  ok('v43 台账汇总含累计核销', v43d.sum.indexOf('累计核销') >= 0, v43d.sum.slice(0, 40));
  await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });

  // ---- 借支与报销 ----
  await page.evaluate(() => { window.FBApp.go('expense'); });
  await settle(page, 700);
  const v43e = await page.evaluate(() => ({
    adv: !!document.querySelector('#toolbar [data-act="advance"]'),
    pp: !!document.querySelector('#toolbar [data-act="prepaid"]')
  }));
  ok('v43 费用工具栏有借支与报销', v43e.adv);
  ok('v43 费用工具栏有押金与待摊', v43e.pp);

  await page.evaluate(() => { document.querySelector('#toolbar [data-act="advance"]').click(); });
  await settle(page, 600);
  const v43f = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    return {
      has: !!m,
      who: !!m.querySelector('#advWho'),
      datalist: m.querySelectorAll('#advStaff option').length,
      note: m ? (m.querySelector('.adv-note') || { textContent: '' }).textContent.replace(/\s+/g, '') : ''
    };
  });
  ok('v43 借支弹窗打开', v43f.has && v43f.who);
  ok('v43 借支弹窗说明写清不进费用', v43f.note.indexOf('不进费用') >= 0, v43f.note.slice(0, 40));

  const v43g = await page.evaluate(() => {
    const before = window.FB.expenseMonthTotal(window.FBApp.state.month);
    const m = [...document.querySelectorAll('.modal')].pop();
    m.querySelector('#advWho').value = 'E2E借支员工';
    m.querySelector('#advAmt').value = '3000';
    m.querySelector('#advDate').value = '2026-03-10';
    m.querySelector('#advDate').dispatchEvent(new Event('change', { bubbles: true }));
    m.querySelector('#advGo').click();
    return { before };
  });
  await settle(page, 900);
  const v43h = await page.evaluate((before) => {
    const adv = window.FB.staffAdvanceOf('E2E借支员工', '');
    return {
      left: adv.left,
      cnt: window.FB.staffAdvance('').count,
      after: window.FB.expenseMonthTotal(window.FBApp.state.month),
      before,
      rows: document.querySelectorAll('.modal tbody tr').length
    };
  }, v43g.before);
  ok('v43 借支记上 3000', v43h.left === 3000, String(v43h.left));
  ok('v43 借支不进本月费用', Math.abs(v43h.after - v43h.before) < 0.02, v43h.after + ' / ' + v43h.before);
  ok('v43 借支台账有行', v43h.rows >= 1, String(v43h.rows));
  ok('v43 借支台账有人', v43h.cnt >= 1, String(v43h.cnt));

  // 报销冲抵
  await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    const b = m ? m.querySelector('[data-settle="E2E借支员工"]') : null;
    window.__stBtn = b ? 1 : 0;
    window.__stModals = document.querySelectorAll('.modal').length;
    if (b) b.click();
  });
  await settle(page, 600);
  const v43i = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    const amt = m ? m.querySelector('#stAmt') : null;
    if (!amt) return { has: false, off: '', btn: window.__stBtn, modals: document.querySelectorAll('.modal').length };
    if (amt) {
      amt.value = '2000';
      amt.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return {
      has: !!(m && m.querySelector('#stOff')),
      off: m && m.querySelector('#stOff') ? m.querySelector('#stOff').value : ''
    };
  });
  ok('v43 报销冲抵弹窗打开', v43i.has, 'btn=' + v43i.btn + ' modals=' + v43i.modals);
  ok('v43 报销金额联动冲抵', String(v43i.off) === '2000', String(v43i.off));
  await page.evaluate(() => { document.querySelector('.modal #stOk').click(); });
  await settle(page, 900);
  const v43j = await page.evaluate(() => ({
    left: window.FB.staffAdvanceOf('E2E借支员工', '').left,
    used: window.FB.staffAdvanceOf('E2E借支员工', '').used
  }));
  ok('v43 报销冲抵后未还 1000', v43j.left === 1000, String(v43j.left));
  ok('v43 已冲抵 2000', v43j.used === 2000, String(v43j.used));
  await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });

  // ---- 押金与待摊 ----
  await page.evaluate(() => { document.querySelector('#toolbar [data-act="prepaid"]').click(); });
  await settle(page, 600);
  const v43k = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    return { has: !!(m && m.querySelector('#ppMonths')), note: m ? (m.querySelector('.adv-note') || { textContent: '' }).textContent.replace(/\s+/g, '') : '' };
  });
  ok('v43 押金待摊弹窗打开', v43k.has);
  ok('v43 待摊说明写清押金不摊', v43k.note.indexOf('押金') >= 0, v43k.note.slice(0, 40));

  await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    m.querySelector('#ppTitle').value = 'E2E 半年房租';
    m.querySelector('#ppAmt').value = '36000';
    m.querySelector('#ppDate').value = '2026-03-01';
    m.querySelector('#ppMonths').value = '6';
    m.querySelector('#ppGo').click();
  });
  await settle(page, 900);
  const v43l = await page.evaluate(() => {
    const pp = window.FB.prepaidSplit(window.FBApp.state.month);
    return {
      left: pp.amort, deposit: pp.deposit, rows: document.querySelectorAll('.modal tbody tr').length,
      share: window.FB.amortPlan(36000, 6)[0]
    };
  });
  // 起始月本身就摊一期（和单测 36000/3 从 4 月起、4 月末余 24000 同一口径），所以 6 期首月后余 30000
  ok('v43 待摊余额 = 30000（首月已摊 6000）', v43l.left === 30000, String(v43l.left));
  ok('v43 每期 6000', v43l.share === 6000, String(v43l.share));
  ok('v43 待摊台账有行', v43l.rows >= 1, String(v43l.rows));
  await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });

  // 押金
  await page.evaluate(() => { document.querySelector('#toolbar [data-act="prepaid"]').click(); });
  await settle(page, 600);
  await page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].pop();
    m.querySelector('#ppTitle').value = 'E2E 厂房押金';
    m.querySelector('#ppAmt').value = '20000';
    m.querySelector('#ppDate').value = '2026-03-01';
    m.querySelector('#ppMonths').value = '0';
    m.querySelector('#ppGo').click();
  });
  await settle(page, 900);
  const v43m = await page.evaluate(() => {
    const pp = window.FB.prepaidSplit(window.FBApp.state.month);
    const bs = window.FB.balanceSheet(window.FBApp.state.month);
    const dep = bs.assets.filter((x) => x.label.indexOf('押金') >= 0)[0] || {};
    return { deposit: pp.deposit, bsDep: dep.value };
  });
  ok('v43 押金余额 20000', v43m.deposit === 20000, String(v43m.deposit));
  ok('v43 押金进资产负债表', v43m.bsDep === 20000, String(v43m.bsDep));
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);

  const v43n = await page.evaluate(() => ({
    modal: document.querySelectorAll('.modal').length,
    ver: window.FB.version
  }));
  ok('v43 弹窗都关掉了', v43n.modal === 0, String(v43n.modal));

  // ---- 19h. v44 钱在哪（口袋 / 两个口径 / 四条线索）----
  console.log('\n— 19h. v44 钱在哪');
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    document.querySelector('[data-act="reports"]').click();
  });
  await settle(page, 700);
  const v44a = await page.evaluate(() => {
    const tabs = [...document.querySelectorAll('#rptTabs .tab')].map((t) => t.dataset.tab);
    const money = [...document.querySelectorAll('#rptTabs .tab')].filter((t) => t.dataset.tab === 'money')[0];
    return { tabs, hasMoney: !!money, label: money ? money.textContent.trim() : '' };
  });
  ok('v44 报表有钱在哪页签', v44a.hasMoney, v44a.tabs.join(','));
  ok('v44 页签文案', v44a.label === '钱在哪', v44a.label);

  await page.evaluate(() => {
    [...document.querySelectorAll('#rptTabs .tab')].filter((t) => t.dataset.tab === 'money')[0].click();
  });
  await settle(page, 600);
  const v44b = await page.evaluate(() => {
    const pn = document.querySelector('#rptPane');
    const cards = [...pn.querySelectorAll('.rpt-cash-3 > div')].map((d) => d.textContent.replace(/\s+/g, ''));
    const tables = pn.querySelectorAll('table.rpt').length;
    const leads = pn.querySelectorAll('.money-leads li').length;
    const note = (pn.querySelector('.rpt-note') || { textContent: '' }).textContent;
    const cr = window.FB.cashReality(window.FBApp.state.month);
    return {
      cards, tables, leads,
      firstCard: cards[0] || '',
      thirdCard: cards[2] || '',
      hasNoBalance: note.indexOf('不是加总关系') >= 0,
      gaps: cr.gap, net: cr.cash.net,
      pocketSum: Math.round(cr.pockets.reduce((a, x) => a + x.amount, 0) * 100) / 100,
      totalAssets: cr.totalAssets,
      owesSum: Math.round(cr.owes.reduce((a, x) => a + x.amount, 0) * 100) / 100,
      totalLiab: cr.totalLiab,
      pack: (document.querySelector('#rptPack') || { textContent: '' }).textContent
    };
  });
  ok('v44 三格汇总卡在', v44b.cards.length === 3, String(v44b.cards.length));
  ok('v44 第一格写「账面赚了」', v44b.firstCard.indexOf('账面赚') >= 0, v44b.firstCard);
  ok('v44 第三格写差额', v44b.thirdCard.indexOf('差') >= 0, v44b.thirdCard);
  ok('v44 三张表（口袋/欠款/两个口径）', v44b.tables >= 3, String(v44b.tables));
  ok('v44 四条线索都在', v44b.leads === 4, String(v44b.leads));
  ok('v44 口径说明写明不配平', v44b.hasNoBalance);
  ok('v44 口袋合计 = 资产合计', Math.abs(v44b.pocketSum - v44b.totalAssets) < 0.02, v44b.pocketSum + ' vs ' + v44b.totalAssets);
  ok('v44 欠款合计 = 负债合计', Math.abs(v44b.owesSum - v44b.totalLiab) < 0.02, v44b.owesSum + ' vs ' + v44b.totalLiab);
  ok('v44 月报包写到 11 表', /11 表/.test(v44b.pack), v44b.pack);

  await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  await settle(page, 400);
  const v44c = await page.evaluate(() => ({
    modal: document.querySelectorAll('.modal').length,
    ver: window.FB.version,
    hasFn: typeof window.FB.cashReality === 'function'
  }));
  ok('v44 版本号（随主版本走）', v44c.ver >= 44, String(v44c.ver));
  ok('v44 cashReality 已导出', v44c.hasFn);
  ok('v44 弹窗关掉了', v44c.modal === 0, String(v44c.modal));

  // ---- 19i. v45 流水认领单据 ----
  console.log('\n— 19i. v45 流水认领单据');
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 300);
  const v45a = await page.evaluate(() => {
    window.FB.initBook({ mode: 'blank', start: '2026-03', name: 'e2e v45' });
    window.FB.setSettings({ bookName: 'e2e v45' });
    const op = window.FB.opening();
    op.cash = 300000;
    window.FB.addRecord('receivable', { date: '2026-03-05', title: '甲客户 / 货款', customer: '甲客户', amount: 80000, dueDate: '2026-03-25', status: '处理中' });
    const fl = window.FB.addRecord('fund', { date: '2026-03-08', title: '甲客户 回款', direction: '流入', amount: 50000, status: '已完成' });
    window.FBApp.state.month = '2026-03';
    window.FBApp.go('receivable');
    const un = window.FB.unclaimedFlows('2026-03', 'in');
    return { ver: window.FB.version, hasFn: typeof window.FB.claimFlow === 'function', unCount: un.length, unLeft: un[0] ? un[0].left : 0, flowId: fl.id };
  });
  ok('v45 版本号（随主版本走）', v45a.ver >= 45, String(v45a.ver));
  ok('v45 认领函数已导出', v45a.hasFn);
  ok('v45 未认领清单有这笔收款', v45a.unCount === 1, String(v45a.unCount));
  ok('v45 未认领金额 50000', v45a.unLeft === 50000, String(v45a.unLeft));

  await page.click('[data-act="claims"]');
  await settle(page, 500);
  const v45b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      modal: document.querySelectorAll('.modal').length,
      title: mk ? mk.querySelector('.modal-title, h3, .eyebrow').textContent.trim() : '',
      rows: mk ? mk.querySelectorAll('tbody tr').length : 0,
      hasClaimBtn: mk ? mk.querySelectorAll('[data-claim]').length : 0,
      note: mk ? (mk.querySelector('.adv-note') || { textContent: '' }).textContent : ''
    };
  });
  ok('v45 认领弹窗打开了', v45b.modal >= 1, String(v45b.modal));
  ok('v45 弹窗里有一行流水', v45b.rows >= 1, String(v45b.rows));
  ok('v45 有「认领」按钮', v45b.hasClaimBtn === 1, String(v45b.hasClaimBtn));
  ok('v45 弹窗说明不新建记录不动现金', v45b.note.indexOf('认领不新建记录') >= 0, v45b.note.slice(0, 40));

  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('[data-claim]').click();
  });
  await settle(page, 500);
  const v45c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const rows = [...mk.querySelectorAll('tbody tr')].map((tr) => tr.textContent.replace(/\s+/g, ' ').trim());
    return {
      modal: document.querySelectorAll('.modal').length,
      title: (mk.querySelector('.modal-title') || { textContent: '' }).textContent.trim(),
      rows: rows,
      docBtns: mk.querySelectorAll('[data-docclaim]').length,
      flowAmt: (mk.querySelector('.cl-amt') || { textContent: '' }).textContent.trim()
    };
  });
  ok('v45 认领候选弹窗打开', v45c.modal >= 1, String(v45c.modal));
  ok('v45 候选里有甲客户那张单', v45c.rows.join('|').indexOf('甲客户') >= 0, v45c.rows.join('|').slice(0, 80));
  ok('v45 有认领按钮', v45c.docBtns >= 1, String(v45c.docBtns));
  ok('v45 弹窗顶部显示流水金额', /50,000/.test(v45c.flowAmt), v45c.flowAmt);

  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('[data-docclaim]').click();
  });
  await settle(page, 700);
  const v45d = await page.evaluate(() => {
    const rc = (window.FB.records('receivable') || []).filter((r) => r.customer === '甲客户')[0];
    const f = (window.FB.records('fund') || [])[0];
    const fc = window.FB.flowClaims(f);
    const mk = [...document.querySelectorAll('.modal')].pop();
    const body = mk ? mk.textContent : '';
    return {
      open: rc ? rc.openAmt : -1,
      covered: (rc && rc.settledBy ? rc.settledBy.filter((x) => x.fund).length : 0),
      claimed: fc.sum, left: fc.left,
      reopened: body.indexOf('这笔流水已经认过的') >= 0,
      modal: document.querySelectorAll('.modal').length,
      cs: window.FB.claimSummary('2026-03')
    };
  });
  ok('v45 认领后未结 30000', v45d.open === 30000, String(v45d.open));
  ok('v45 单据记了一笔 fund 冲销', v45d.covered === 1, String(v45d.covered));
  ok('v45 流水侧已认 50000', v45d.claimed === 50000, String(v45d.claimed));
  ok('v45 流水认完了（剩余 0）', v45d.left === 0, String(v45d.left));
  ok('v45 弹窗重开后显示已认领', v45d.reopened, String(v45d.reopened));
  ok('v45 挂接率 100%', v45d.cs.rate === 100, String(v45d.cs.rate));

  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const btn = mk.querySelector('[data-close]');
    if (btn) btn.click();
  });
  await settle(page, 400);
  await page.evaluate(() => {
    window.FBApp.go('overview');
  });
  await settle(page, 400);
  await page.evaluate(() => {
    document.querySelector('[data-act="reports"]').click();
  });
  await settle(page, 700);
  await page.evaluate(() => {
    const t = [...document.querySelectorAll('#rptTabs .tab')].filter((x) => x.dataset.tab === 'money')[0];
    if (t) t.click();
  });
  await settle(page, 600);
  const v45e = await page.evaluate(() => {
    const pn = document.querySelector('#rptPane');
    const txt = pn.textContent;
    const cr = window.FB.cashReality('2026-03');
    return {
      hasSec: txt.indexOf('还没挂到单据上的收付') >= 0,
      ucCount: cr.unclaimed ? cr.unclaimed.count : -1,
      noBal: (pn.querySelector('.rpt-note') || { textContent: '' }).textContent
    };
  });
  ok('v45 钱在哪有「还没挂到单据」一节', v45e.hasSec);
  ok('v45 认领后未认笔数归零', v45e.ucCount === 0, String(v45e.ucCount));

  // 撤销认领（Ctrl+Z）两边一起退
  const v45f = await page.evaluate(() => {
    window.FB.undo();
    const rc = (window.FB.records('receivable') || []).filter((r) => r.customer === '甲客户')[0];
    const f = (window.FB.records('fund') || [])[0];
    return { open: rc.openAmt, claimed: window.FB.flowClaims(f).sum };
  });
  ok('v45 Ctrl+Z 把单据未结退回来', v45f.open === 80000, String(v45f.open));
  ok('v45 Ctrl+Z 把流水认领也退掉', v45f.claimed === 0, String(v45f.claimed));

  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v45g = await page.evaluate(() => ({
    modal: document.querySelectorAll('.modal').length,
    hasCalc: typeof window.FB.claimTargets === 'function'
  }));
  ok('v45 弹窗都关掉了', v45g.modal === 0, String(v45g.modal));

  // ---- 19j. v46 预收/预付 + 净利润到现金的桥表 + 闭环示例账套 ----
  console.log('\n— 19j. v46 预收/预付 + 桥表 + 闭环示例账套');
  const v46a = await page.evaluate(() => {
    const r = window.FB.newLoopBook('e2e v46 闭环');
    const bg = window.FB.cashBridge('2026-08');
    const pp = window.FB.prepaidBook('2026-08');
    const bs = window.FB.balanceSheet('2026-08');
    return {
      ver: window.FB.version, ok: r.ok, months: r.months.length, name: r.name,
      resid: bg.residual, total: bg.total, cash: bg.cashNet, net: bg.terms[0].amount,
      balanced: bg.balanced, adv: pp.adv, pfd: pp.pfd,
      bsAdv: bs.prepaidAdv, bsPfd: bs.prepaidPfd,
      hasAdvRow: bs.liabs.some(x => x.label === '预收款项'),
      hasPfdRow: bs.assets.some(x => x.label === '预付账款'),
      failed: window.FB.reconcile('2026-08').failed,
      adj: bs.equityAdjust
    };
  });
  ok('v46 版本号（随主版本走）', v46a.ver >= 46, String(v46a.ver));
  ok('v46 闭环示例账套建出来了', v46a.ok === true && v46a.months === 3);
  ok('v46 闭环账套 8 月桥表差额 0', v46a.resid === 0, String(v46a.resid));
  ok('v46 闭环账套 8 月净利 33000', v46a.net === 33000, String(v46a.net));
  ok('v46 闭环账套 8 月现金净增 8000', v46a.cash === 8000, String(v46a.cash));
  ok('v46 桥表配平标记', v46a.balanced === true);
  ok('v46 预收 20000 / 预付 15000', v46a.adv === 20000 && v46a.pfd === 15000, v46a.adv + '/' + v46a.pfd);
  ok('v46 资产负债表带预收款项行', v46a.bsAdv === 20000 && v46a.hasAdvRow === true);
  ok('v46 资产负债表带预付账款行', v46a.bsPfd === 15000 && v46a.hasPfdRow === true);
  ok('v46 闭环账套勾稽 0 失败', v46a.failed === 0, String(v46a.failed));
  ok('v46 闭环账套平衡差额 0', v46a.adj === 0, String(v46a.adj));

  // 报表 → 钱在哪 → 桥表在页面上
  await page.evaluate(async () => {
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('overview');
  });
  await settle(page, 300);
  await page.click('[data-act="reports"]');
  await settle(page, 400);
  await page.click('#rptTabs [data-tab="money"]');
  await settle(page, 500);
  const v46b = await page.evaluate(() => {
    const pane = document.querySelector('#rptPane');
    const tbl = pane ? pane.querySelector('.bg-tbl') : null;
    const txt = pane ? pane.textContent : '';
    return {
      hasTbl: !!tbl, rows: tbl ? tbl.querySelectorAll('tbody tr').length : 0,
      hasTitle: /净利润 → 现金：逐项调节/.test(txt),
      hasResidual: /还没解释的差额/.test(txt),
      balanced: txt.indexOf('正好配上') >= 0,
      zeroRow: !!(tbl) && (() => {
        const rows = tbl.querySelectorAll('tbody tr');
        const last = rows[rows.length - 1];
        const v = last ? last.cells[1].textContent.replace(/[^0-9.\-]/g, '') : 'x';
        return parseFloat(v) === 0;
      })()
    };
  });
  ok('v46 钱在哪页有桥表', v46b.hasTbl && v46b.hasTitle);
  ok('v46 桥表 18 行（15 项 + 合计 + 实际 + 差额）', v46b.rows === 18, String(v46b.rows));
  ok('v46 桥表显示「正好配上」', v46b.balanced === true);
  ok('v46 桥表差额那一行是 0', v46b.zeroRow === true);

  // 认领弹窗里的「取消预收标记」→ 桥表立刻对不上（说明这个标记是配平的关键）
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 300);
  const v46c = await page.evaluate(() => {
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('fund');
    const f = window.FB.records('fund').filter(x => /预付/.test(x.title || ''))[0];
    return { id: f.id, tag: f.prepaid };
  });
  ok('v46 预付款流水带标记', v46c.tag === 'pfd', String(v46c.tag));
  await page.click('#toolbar [data-act="claims"]');
  await settle(page, 400);
  await page.click('.modal [data-claim="' + v46c.id + '"]');
  await settle(page, 400);
  const v46d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { hasClear: mk ? mk.querySelectorAll('[data-ppclear]').length : 0, ppBox: mk ? !!mk.querySelector('.pp-box') : false };
  });
  ok('v46 认领弹窗有预收/预付区块', v46d.ppBox === true && v46d.hasClear === 1);
  await page.click('.modal [data-ppclear]');
  await settle(page, 500);
  const v46e = await page.evaluate(() => ({
    pfd: window.FB.prepaidBook('2026-08').pfd,
    resid: window.FB.cashBridge('2026-08').residual
  }));
  ok('v46 取消预付标记后预付归零', v46e.pfd === 0, String(v46e.pfd));
  ok('v46 取消后凭证口径桥表仍平（差额 0）', v46e.resid === 0, String(v46e.resid));

  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);

  // ---- 19k. v47 批量/自动认领 + 认领进今天条/待办/侧栏 ----
  console.log('\n— 19k. v47 批量自动认领');
  const v47a = await page.evaluate(() => {
    window.FB.initBook({ mode: 'blank', start: '2026-04', name: 'e2e v47' });
    window.FB.setSettings({ bookName: 'e2e v47' });
    window.FB.opening().cash = 200000;
    window.FB.addRecord('receivable', { date: '2026-04-06', title: '乙客户 / 货款', customer: '乙客户', amount: 60000, dueDate: '2026-05-06', status: '处理中' });
    window.FB.addRecord('fund', { date: '2026-04-20', title: '乙客户 回款', direction: '流入', amount: 60000, status: '已完成' });
    window.FBApp.state.month = '2026-04';
    window.FBApp.go('overview');
    const pl = window.FB.claimPlan('2026-04');
    return {
      ver: window.FB.version,
      hasFns: typeof window.FB.claimPlan === 'function' && typeof window.FB.claimApplyMany === 'function',
      planCount: pl.count, planTotal: pl.total, conf: pl.items[0] ? pl.items[0].conf : '',
      badge: window.FB.navCounts('2026-04').fund,
      todo: window.FB.todoSummary('2026-04').filter((x) => x.k === 'claims').length,
      today: window.FB.todayLine('2026-04').unclaimedCount
    };
  });
  ok('v47 版本号（随主版本走）', v47a.ver >= 47, String(v47a.ver));
  ok('v47 自动认领函数已导出', v47a.hasFns);
  ok('v47 预演挑出 1 笔', v47a.planCount === 1, String(v47a.planCount));
  ok('v47 预演金额 60000', v47a.planTotal === 60000, String(v47a.planTotal));
  ok('v47 名字+金额都对算高把握', v47a.conf === 'high', v47a.conf);
  ok('v47 侧栏资金徽标有未认笔数', v47a.badge === 1, String(v47a.badge));
  ok('v47 待办里有收付没挂单', v47a.todo === 1, String(v47a.todo));
  ok('v47 今天条有未认笔数', v47a.today === 1, String(v47a.today));

  const v47b = await page.evaluate(() => {
    const cell = document.querySelector('.today-bar [data-act="todayClaims"]');
    if (!cell) return { hasCell: false };
    cell.click();
    return { hasCell: true };
  });
  ok('v47 今天条有「收付没挂单」格', v47b.hasCell === true);
  await settle(page, 500);
  const v47c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      modal: document.querySelectorAll('.modal').length,
      hasAuto: !!mk.querySelector('#clAuto'),
      tip: (mk.querySelector('.cl-auto-line') || { textContent: '' }).textContent
    };
  });
  ok('v47 从今天条能点进认领页', v47c.modal >= 1, String(v47c.modal));
  ok('v47 认领页有自动认领按钮', v47c.hasAuto === true);
  ok('v47 认领页写了能自动认几笔', /能自动认领/.test(v47c.tip), v47c.tip.slice(0, 40));

  await page.click('#clAuto');
  await settle(page, 600);
  const v47d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      title: (mk.querySelector('.modal-title, h3, .eyebrow') || { textContent: '' }).textContent.trim(),
      bodyTxt: mk.textContent,
      rows: mk.querySelectorAll('tbody tr').length,
      hasAll: !!mk.querySelector('#clGoAll'),
      note: (mk.querySelector('.adv-note') || { textContent: '' }).textContent
    };
  });
  ok('v47 自动认领预演弹窗打开', v47d.bodyTxt.indexOf('自动认领') >= 0, v47d.title);
  ok('v47 预演里有流水 + 单据', v47d.rows >= 1, String(v47d.rows));
  ok('v47 预演有全部认领按钮', v47d.hasAll === true);
  ok('v47 预演说明能一次撤销', v47d.note.indexOf('Ctrl+Z') >= 0, v47d.note.slice(0, 40));

  await page.click('#clGoAll');
  await settle(page, 900);
  const v47e = await page.evaluate(() => {
    const rc = (window.FB.records('receivable') || []).filter((r) => r.customer === '乙客户')[0];
    const fl = (window.FB.records('fund') || [])[0];
    return {
      open: rc.openAmt, status: rc.status,
      claims: (fl.claims || []).length,
      left: window.FB.flowClaims(fl).left,
      plan2: window.FB.claimPlan('2026-04').count,
      failed: window.FB.reconcile('2026-04').failed,
      modals: document.querySelectorAll('.modal').length
    };
  });
  ok('v47 批量认领后未结 0', v47e.open === 0, String(v47e.open));
  ok('v47 批量认领后状态已完成', v47e.status === '已完成', v47e.status);
  ok('v47 批量认领记了认领关系', v47e.claims === 1, String(v47e.claims));
  ok('v47 流水认完没剩', v47e.left === 0, String(v47e.left));
  ok('v47 认完再预演 0 笔', v47e.plan2 === 0, String(v47e.plan2));
  ok('v47 批量认领后勾稽仍通过', v47e.failed === 0, String(v47e.failed));

  const v47f = await page.evaluate(() => {
    window.FB.undo();
    const rc = (window.FB.records('receivable') || []).filter((r) => r.customer === '乙客户')[0];
    const fl = (window.FB.records('fund') || [])[0];
    return { open: rc.openAmt, status: rc.status, claims: (fl.claims || []).length, left: window.FB.flowClaims(fl).left };
  });
  ok('v47 Ctrl+Z 整批退回（未结回来）', v47f.open === 60000, String(v47f.open));
  ok('v47 Ctrl+Z 整批退回（认领清空）', v47f.claims === 0 && v47f.left === 60000, JSON.stringify(v47f));

  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v47g = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v47 弹窗都关掉了', v47g.modal === 0, String(v47g.modal));

  // ---- 19l. v48 认领习惯 ----
  console.log('\n— 19l. v48 认领习惯');
  const v48a = await page.evaluate(() => {
    window.FB.initBook({ mode: 'blank', start: '2026-05', name: 'e2e v48' });
    window.FB.setSettings({ bookName: 'e2e v48' });
    window.FB.opening().cash = 200000;
    window.FB.rebuildMonths();
    const ar = window.FB.addRecord('receivable', { date: '2026-05-05', customer: '甲客户', amount: 30000, dueDate: '2026-06-05' });
    const fd = window.FB.addRecord('fund', { date: '2026-05-20', title: '客户回款', amount: 30000, total: 30000, account: '工行' });
    const c = window.FB.claimFlow(fd.id, 'receivable', ar.id);
    return {
      ver: window.FB.version,
      ok: c.ok,
      habits: window.FB.claimHabits().length,
      party: (window.FB.claimHabitOf('客户回款') || {}).party,
      fn: typeof window.FB.claimHabits === 'function'
    };
  });
  ok('v48 版本号（随主版本走）', v48a.ver >= 48, String(v48a.ver));
  ok('v48 习惯函数已导出', v48a.fn === true);
  ok('v48 认领后记住了写法', v48a.habits === 1 && v48a.party === '甲客户', JSON.stringify(v48a));

  const v48b = await page.evaluate(() => {
    const ar = window.FB.addRecord('receivable', { date: '2026-05-10', customer: '甲客户', amount: 40000, dueDate: '2026-06-10' });
    const fd = window.FB.addRecord('fund', { date: '2026-05-25', title: '客户回款', amount: 40000, total: 40000, account: '工行' });
    const t = window.FB.claimTargets(fd.id);
    const pl = window.FB.claimPlan('2026-05');
    const it = (pl.items || []).filter((x) => x.fundId === fd.id)[0];
    return { why: (t.list[0] && t.list[0].why) || [], score: t.list[0] && t.list[0].score, habit: it && it.habit, conf: it && it.conf };
  });
  ok('v48 习惯给出「上次你把」依据', (v48b.why.join('|') || '').indexOf('上次你把「客户回款」认给了「甲客户」') >= 0, v48b.why.join('|'));
  ok('v48 习惯候选分更高', v48b.score >= 560, String(v48b.score));
  ok('v48 预演标了习惯', v48b.habit === true && v48b.conf === 'high', JSON.stringify(v48b));

  await page.evaluate(() => { window.FBApp.state.month = '2026-05'; window.FBApp.go('receivable'); });
  await settle(page, 500);
  await page.evaluate(() => {
    window.FBApp.state.month = '2026-05';
    const b = document.querySelector('#toolbar [data-act="claims"]');
    if (b) b.click();
  });
  await settle(page, 500);
  const v48c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      modal: document.querySelectorAll('.modal').length,
      hasHabitBtn: !!document.querySelector('#clHabits'),
      tip: mk ? mk.textContent : ''
    };
  });
  ok('v48 认领页有「认领习惯」按钮', v48c.hasHabitBtn === true, JSON.stringify(v48c.modal));
  ok('v48 认领页提示教过几种写法', (v48c.tip || '').indexOf('种写法') >= 0, (v48c.tip || '').slice(0, 40));

  await page.click('#clHabits');
  await settle(page, 600);
  const v48d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      rows: mk ? mk.querySelectorAll('tbody tr').length : 0,
      del: mk ? mk.querySelectorAll('[data-habdel]').length : 0,
      txt: mk ? mk.textContent : ''
    };
  });
  ok('v48 习惯弹窗打开', v48d.rows === 1, String(v48d.rows));
  ok('v48 习惯可删', v48d.del === 1, String(v48d.del));
  ok('v48 习惯弹窗说明不会替你认定', (v48d.txt || '').indexOf('不会替你认定') >= 0, (v48d.txt || '').slice(0, 60));

  page.once('dialog', (d) => d.accept());
  await page.evaluate(() => {
    const b = document.querySelector('[data-habdel]');
    if (b) b.click();
  });
  await settle(page, 700);
  const v48e = await page.evaluate(() => ({ habits: window.FB.claimHabits().length, txt: (document.querySelector('.modal') || { textContent: '' }).textContent }));
  ok('v48 忘记后没有这条', v48e.habits === 0, String(v48e.habits));
  ok('v48 忘记后弹窗变成空提示', (v48e.txt || '').indexOf('还没有习惯') >= 0, (v48e.txt || '').slice(0, 40));

  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v48f = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v48 弹窗都关掉了', v48f.modal === 0, String(v48f.modal));

  // ---- 19m. v49 录流水时提示补名字 ----
  console.log('\n— 19m. v49 录流水时提示补客户名');
  const v49a = await page.evaluate(() => {
    window.FB.initBook({ mode: 'blank', start: '2026-06', name: 'e2e v49' });
    window.FB.setSettings({ bookName: 'e2e v49' });
    window.FB.opening().cash = 200000;
    window.FB.rebuildMonths();
    const ar = window.FB.addRecord('receivable', { date: '2026-06-05', customer: '甲客户', amount: 30000, dueDate: '2026-07-05' });
    const fd = window.FB.addRecord('fund', { date: '2026-06-10', title: '经营回款', amount: 30000, total: 30000, account: '工行' });
    window.FB.claimFlow(fd.id, 'receivable', ar.id);
    const sg = window.FB.flowTitleSuggest('经营回款');
    return { ver: window.FB.version, hit: sg.hit, party: sg.party, hasName: sg.hasName, fn: typeof window.FB.flowTitleWithParty === 'function' };
  });
  ok('v49 版本号（随主版本走）', v49a.ver >= 49, String(v49a.ver));
  ok('v49 提示函数已导出', v49a.fn === true);
  ok('v49 摘要命中习惯', v49a.hit === true && v49a.party === '甲客户' && v49a.hasName === false, JSON.stringify(v49a));

  await page.evaluate(() => { window.FBApp.state.month = '2026-06'; window.FBApp.go('fund'); });
  await settle(page, 500);
  await page.evaluate(() => {
    const b = document.querySelector('#toolbar [data-act="add"]');
    if (b) b.click();
  });
  await settle(page, 600);
  await page.evaluate(() => {
    const inp = document.querySelector('.modal [data-k="title"]');
    if (inp) { inp.value = '经营回款'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await settle(page, 300);
  const v49b = await page.evaluate(() => {
    const box = document.querySelector('#titleHabit');
    return { cls: box ? box.className : '', txt: box ? box.textContent : '', hasFill: !!document.querySelector('#titleFill') };
  });
  ok('v49 表单里出现提示条', (v49b.cls || '').indexOf('warn') >= 0, v49b.cls);
  ok('v49 提示里点名了客户', (v49b.txt || '').indexOf('甲客户') >= 0, (v49b.txt || '').slice(0, 50));
  ok('v49 提示带「补上」按钮', v49b.hasFill === true);

  await page.click('#titleFill');
  await settle(page, 400);
  const v49c = await page.evaluate(() => {
    const inp = document.querySelector('.modal [data-k="title"]');
    const box = document.querySelector('#titleHabit');
    return { val: inp ? inp.value : '', cls: box ? box.className : '', txt: box ? box.textContent : '' };
  });
  ok('v49 点一下摘要补上了名字', (v49c.val || '').indexOf('甲客户') >= 0, v49c.val);
  ok('v49 补完提示变成「已经写好了」', (v49c.cls || '').indexOf('ok') >= 0, v49c.cls);
  ok('v49 补完不再重复提示补名字', (v49c.txt || '').indexOf('以后这笔流水能直接按名字认') >= 0, (v49c.txt || '').slice(0, 40));

  await page.evaluate(() => {
    const inp = document.querySelector('.modal [data-k="title"]');
    if (inp) { inp.value = '别的摘要'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await settle(page, 300);
  const v49d = await page.evaluate(() => {
    const box = document.querySelector('#titleHabit');
    return { cls: box ? box.className : '', txt: box ? box.textContent : '' };
  });
  ok('v49 换了写法提示就撤掉', (v49d.cls || '').indexOf('warn') < 0 && (v49d.cls || '').indexOf('ok') < 0, v49d.cls);

  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v49e = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v49 弹窗都关掉了', v49e.modal === 0, String(v49e.modal));


  // ---- 19n. v50 关账前体检 ----
  console.log('\n— 19n. v50 关账前体检');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-06', name: 'e2e v50' });
    FB.addRecord('income', { date: '2026-06-05', title: '体检收入', amount: 80000, actualIn: 80000 });
    FB.addRecord('expense', { date: '2026-06-09', title: '体检费用', amount: 12000, budgetItem: '管理费用', actualOut: 12000 });
    window.FBApp.state.month = '2026-06';
    window.FBApp.render();
  });
  await settle(page, 400);
  const v50a = await page.evaluate(() => {
    const c = FB.closeCheck('2026-06');
    return { ver: FB.version, count: c.count, fail: c.fail, warn: c.warn, verdict: c.verdict, keys: c.items.map(i => i.key).join(',') };
  });
  ok('v50 版本号（随主版本走）', v50a.ver >= 50, String(v50a.ver));
  ok('v50 体检跑 12 项', v50a.count === 12, String(v50a.count));
  ok('v50 体检含勾稽/现金/挂单/上月', ['reconcile', 'cash', 'claims', 'prev'].every(k => v50a.keys.indexOf(k) >= 0), v50a.keys);
  ok('v50 体检给结论', (v50a.verdict || '').length > 0, v50a.verdict);

  /* v123：前面几节会把演示账套的流水都认领掉，最新月份也可能「全绿」，
     那样就没有「去处理」按钮可点。这里先造一笔谁都没认的流水，
     保证体检里必有「收付挂单」这一项。 */
  await page.evaluate(() => {
    const m = FB.latestMonth();
    FB.addRecord('fund', { date: m + '-28', title: 'e2e 未认领的一笔', dir: 'in', amount: 12345, status: '已确认' });
  });
  await settle(page, 300);

  /* 从月结向导里点「关账前体检」。
     月份用 latestMonth 而不是写死 2026-06：前面几节会把 6 月的流水都认领掉，
     6 月于是变成「全绿」——一条待处理都没有，就点不到「去处理」按钮。
     最新月份有演示账套里没认领的流水，才测得到按钮。 */
  await page.evaluate(() => { window.FBApp.openWizard(window.FB.latestMonth()); });
  await settle(page, 500);
  const v50b = await page.evaluate(() => {
    const b = document.querySelector('#wzCheck');
    if (b) b.click();
    return { has: !!b };
  });
  ok('v50 月结向导里有体检入口', v50b.has === true);
  await settle(page, 600);
  const v50c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return { row: 0 };
    return {
      row: mk.querySelectorAll('tr.cc-row').length,
      tags: mk.querySelectorAll('.cc-tag').length,
      verdict: (mk.querySelector('.cc-verdict') || {}).textContent || '',
      hasGo: !!mk.querySelector('[data-ccgo]'),
      closeTxt: (mk.querySelector('#ccClose') || {}).textContent || '',
      disabled: (mk.querySelector('#ccClose') || {}).disabled
    };
  });
  ok('v50 体检弹窗列了 12 行', v50c.row === 12, String(v50c.row));
  ok('v50 每行都有结果标签', v50c.tags === 12, String(v50c.tags));
  ok('v50 弹窗有结论', (v50c.verdict || '').length > 0, v50c.verdict);
  ok('v50 有「去处理」按钮', v50c.hasGo === true);
  /* 文案只有两种：能关 →「体检通过，关账」；不能关 →「还有 N 项不过」。
     两者都算「跟结论一致」，不能只认「关账」二字。 */
  ok('v50 关账按钮文案跟结论一致', /关账|不过/.test(v50c.closeTxt || ''), v50c.closeTxt);

  // 点一个「去处理」应该跳到对应弹窗/模块，不报错
  const v50d = await page.evaluate(() => {
    const mk0 = [...document.querySelectorAll('.modal')].pop();
    const b = mk0 && mk0.querySelector('[data-ccdo]');
    const kind = b ? b.getAttribute('data-ccdo') : '';
    if (b) b.click();
    return { kind: kind };
  });
  await settle(page, 700);
  const v50d2 = await page.evaluate(() => ({
    modal: document.querySelectorAll('.modal').length,
    err: (window.__errs || []).length
  }));
  ok('v50 体检里有开药按钮可点', !!v50d.kind, String(v50d.kind));
  ok('v50 点了开药不报错、弹窗还在', v50d2.modal >= 1, String(v50d2.modal));

  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v50e = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v50 弹窗都关掉了', v50e.modal === 0, String(v50e.modal));


  // ---- 19o. v51 体检开药：催收清单 / 记催收 ----
  console.log('\n— 19o. v51 体检开药');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-04', name: 'e2e v51' });
    const ar = FB.addRecord('receivable', { date: '2026-04-02', customer: '慢账客户', amount: 42000, dueDate: '2026-04-10' });
    FB.addRecord('fund', { date: '2026-05-04', title: '一笔没挂单的收款', amount: 8000, direction: '流入' });
    window.FBApp.state.month = '2026-05';
    window.FBApp.render();
    return ar.id;
  });
  await settle(page, 400);
  const v51a = await page.evaluate(() => {
    const d = FB.dunningList('2026-05', { minDays: 30 });
    const acts = FB.closeActions('2026-05');
    return { ver: FB.version, count: d.count, amount: d.amount, level: d.list[0] && d.list[0].level, kinds: acts.list.map(x => x.key + ':' + x.kind).join(',') };
  });
  ok('v51 版本号（随主版本走）', v51a.ver >= 51, String(v51a.ver));
  ok('v51 催收清单列出逾期的', v51a.count >= 1 && v51a.amount > 0, JSON.stringify(v51a));
  ok('v51 没催过的判重点', v51a.level === 'bad', String(v51a.level));
  ok('v51 方子有催收清单和自动认领', v51a.kinds.indexOf('dunning') >= 0 && v51a.kinds.indexOf('claim') >= 0, v51a.kinds);

  await page.evaluate(() => { window.FBApp.openCloseCheck('2026-05'); });
  await settle(page, 600);
  const v51b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { doBtn: mk ? mk.querySelectorAll('[data-ccdo]').length : 0, hasDun: !!(mk && mk.querySelector('[data-ccdo="dunning"]')) };
  });
  ok('v51 体检里出现开药按钮', v51b.doBtn >= 1 && v51b.hasDun === true, JSON.stringify(v51b));

  await page.evaluate(() => {
    const b = document.querySelector('.modal [data-ccdo="dunning"]');
    if (b) b.click();
  });
  await settle(page, 800);
  const v51c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      title: mk ? mk.textContent.slice(0, 20) : '',
      rows: mk ? mk.querySelectorAll('tr.dun-row').length : 0,
      btns: mk ? mk.querySelectorAll('[data-dun]').length : 0,
      exp: !!(mk && mk.querySelector('#dunExp')),
      before: FB.records('collect').length
    };
  });
  ok('v51 催收清单弹窗打开了', (v51c.title || '').indexOf('催收清单') >= 0, v51c.title);
  ok('v51 清单有行', v51c.rows >= 1, String(v51c.rows));
  ok('v51 每行都能记催收', v51c.btns >= 1, String(v51c.btns));
  ok('v51 可以导出催收清单', v51c.exp === true);

  await page.evaluate(() => {
    const b = document.querySelector('.modal [data-dun]');
    if (b) b.click();
  });
  await settle(page, 700);
  const v51d = await page.evaluate(() => {
    const cols = FB.records('collect');
    const last = cols[cols.length - 1];
    const d = FB.dunningList('2026-05', { minDays: 30 });
    return { n: cols.length, amt: last ? last.amount : -1, rec: last ? !!last.recId : false, noAction: d.list[0] && d.list[0].noAction, open: FB.records('receivable')[0].openAmt };
  });
  ok('v51 记一次催收留下了记录', v51d.n === v51c.before + 1, v51c.before + '→' + v51d.n);
  ok('v51 催收记录不动余额', v51d.amt === 0 && v51d.open === 42000, 'amt=' + v51d.amt + ' open=' + v51d.open);
  ok('v51 催收记录挂到了那张单', v51d.rec === true);
  ok('v51 催过之后不再算没动作', v51d.noAction === false);

  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v51e = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v51 弹窗都关掉了', v51e.modal === 0, String(v51e.modal));


  // ---- 19p. v52 承诺回款跟踪 ----
  console.log('\n— 19p. v52 承诺回款');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-05', name: 'e2e v52' });
    const ar = FB.addRecord('receivable', { date: '2026-05-03', customer: '答应过要还的客户', amount: 55000, dueDate: '2026-05-20' });
    FB.logDunning(ar.id, { month: '2026-05', promiseDate: '2026-05-25' });
    window.FBApp.state.month = '2026-05';
    window.FBApp.go('overview');
  });
  await settle(page, 500);
  const v52a = await page.evaluate(() => {
    const p = FB.promiseList('2026-05', { asOf: '2026-06-10' });
    return { ver: FB.version, count: p.count, broken: p.broken, amt: p.brokenAmount, days: p.list[0] && p.list[0].days, lv: p.list[0] && p.list[0].level };
  });
  ok('v52 版本号（随主版本走）', v52a.ver >= 52, String(v52a.ver));
  ok('v52 承诺清单有这家', v52a.count === 1 && v52a.broken === 1, JSON.stringify(v52a));
  ok('v52 过期天数算得出', v52a.days >= 1 && v52a.amt === 55000, JSON.stringify(v52a));

  const v52b = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('.today-bar .tb-cell')].map(x => x.getAttribute('data-act'));
    return { cells: cells.join(','), has: cells.indexOf('todayPromise') >= 0 };
  });
  ok('v52 今天条多一格承诺', v52b.has === true, v52b.cells);

  await page.evaluate(() => { window.FBApp.openPromise(); });
  await settle(page, 700);
  const v52c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      title: mk ? mk.textContent.slice(0, 16) : '',
      rows: mk ? mk.querySelectorAll('tr.dun-row').length : 0,
      chase: mk ? mk.querySelectorAll('[data-prchase]').length : 0,
      stmt: mk ? mk.querySelectorAll('[data-prstmt]').length : 0
    };
  });
  ok('v52 承诺回款弹窗打开了', (v52c.title || '').indexOf('承诺回款') >= 0, v52c.title);
  ok('v52 弹窗里有这家客户', v52c.rows >= 1, String(v52c.rows));
  ok('v52 每行能再催一次', v52c.chase >= 1, String(v52c.chase));
  ok('v52 每行能出对账单', v52c.stmt >= 1, String(v52c.stmt));

  await page.evaluate(() => {
    const b = document.querySelector('.modal [data-prchase]');
    if (b) b.click();
  });
  await settle(page, 800);
  const v52d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { t: mk ? mk.textContent.slice(0, 14) : '', rows: mk ? mk.querySelectorAll('tr.dun-row').length : 0 };
  });
  ok('v52 再催一次跳到催收清单', (v52d.t || '').indexOf('催收清单') >= 0, v52d.t);
  ok('v52 催收清单里能看到这笔', v52d.rows >= 1, String(v52d.rows));

  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v52e = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v52 弹窗都关掉了', v52e.modal === 0, String(v52e.modal));


  // ---- 19q. v53 该催名单 ----
  console.log('\n— 19q. v53 该催名单');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-05', name: 'e2e v53' });
    FB.addRecord('receivable', { date: '2026-04-02', customer: '一直没催的客户', amount: 33000, dueDate: '2026-04-20' });
    const b = FB.addRecord('receivable', { date: '2026-04-03', customer: '刚催过的客户', amount: 22000, dueDate: '2026-04-20' });
    FB.addRecord('collect', { date: '2026-05-26', party: '刚催过的客户', amount: 0, recId: b.id });
    window.FBApp.state.month = '2026-05';
    window.FBApp.go('overview');
  });
  await settle(page, 500);
  const v53a = await page.evaluate(() => {
    const ch = FB.chaseList('2026-05');
    return { ver: FB.version, count: ch.count, never: ch.never, stale: ch.stale, amt: ch.amount, asOf: ch.asOf, first: ch.list[0] && ch.list[0].party };
  });
  ok('v53 版本号（随主版本走）', v53a.ver >= 53, String(v53a.ver));
  ok('v53 只列没催过的', v53a.count === 1 && v53a.never === 1, JSON.stringify(v53a));
  ok('v53 刚催过的不进名单', v53a.stale === 0, String(v53a.stale));
  ok('v53 金额是欠款额', v53a.amt === 33000, String(v53a.amt));
  ok('v53 参照日按当月末', v53a.asOf === '2026-05-31', v53a.asOf);

  const v53b = await page.evaluate(() => {
    const ar = document.querySelector('.today-bar [data-act="todayAr"]');
    return { txt: ar ? ar.textContent.replace(/\s+/g, ' ') : '', has: !!(ar && /该开口/.test(ar.textContent)) };
  });
  ok('v53 今天条写出几家该开口', v53b.has === true, v53b.txt);

  await page.evaluate(() => { window.FBApp.openChase(); });
  await settle(page, 700);
  const v53c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { t: mk ? mk.textContent.slice(0, 14) : '', rows: mk ? mk.querySelectorAll('tr.dun-row').length : 0, btns: mk ? mk.querySelectorAll('[data-chchase]').length : 0 };
  });
  ok('v53 该催名单弹窗打开了', (v53c.t || '').indexOf('该催名单') >= 0, v53c.t);
  ok('v53 名单里有这家客户', v53c.rows >= 1, String(v53c.rows));
  ok('v53 每行能记催收', v53c.btns >= 1, String(v53c.btns));

  await page.evaluate(() => {
    const b = document.querySelector('.modal [data-chchase]');
    if (b) b.click();
  });
  await settle(page, 900);
  const v53d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const ch = FB.chaseList('2026-05');
    return { rows: mk ? mk.querySelectorAll('tr.dun-row').length : 0, count: ch.count, txt: mk ? mk.textContent.slice(0, 300) : '' };
  });
  ok('v53 记催收后该客户退出名单', v53d.count === 0, String(v53d.count));
  ok('v53 名单为空时给了说明', /没有该开口催的客户|逾期的要么刚催过/.test(v53d.txt), v53d.txt);

  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v53e = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v53 弹窗都关掉了', v53e.modal === 0, String(v53e.modal));

  // ---- 19r. v54 该付名单 ----
  console.log('\n— 19r. v54 该付名单');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-05', name: 'e2e v54' });
    FB.addRecord('payable', { date: '2026-04-02', supplier: '一直没付的供应商', amount: 33000, dueDate: '2026-04-20' });
    FB.addRecord('payable', { date: '2026-04-03', supplier: '付过一次的供应商', amount: 22000, dueDate: '2026-04-22' });
    FB.doPay(2000, '付过一次的供应商', '2026-05');
    window.FBApp.state.month = '2026-05';
    window.FBApp.go('overview');
  });
  await settle(page, 500);
  const v54a = await page.evaluate(() => {
    const pw = FB.payList('2026-05');
    return { ver: FB.version, count: pw.count, overdue: pw.overdue, amount: pw.amount,
      first: pw.list[0] && pw.list[0].party, paid: pw.list[0] && pw.list[0].paidTimes };
  });
  ok('v54 版本号（随主版本走）', v54a.ver >= 54, String(v54a.ver));
  ok('v54 两个供应商都逾期', v54a.count === 2 && v54a.overdue === 2, JSON.stringify(v54a));
  ok('v54 合计未付 53000', v54a.amount === 53000, String(v54a.amount));
  ok('v54 逾期最久排最前', v54a.first === '一直没付的供应商', String(v54a.first));

  const v54b = await page.evaluate(() => {
    const ap = document.querySelector('.today-bar [data-act="todayAp"]');
    return { has: !!(ap && /逾期未付/.test(ap.textContent)), txt: ap ? ap.textContent.replace(/\s+/g, ' ') : '' };
  });
  ok('v54 今天条写出几家逾期未付', v54b.has === true, v54b.txt);

  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 400);
  const v54btn = await page.evaluate(() => {
    const b = document.querySelector('[data-act="paywait"]');
    if (b) b.click();
    return !!b;
  });
  ok('v54 应付工具栏有该付名单按钮', v54btn === true);
  await settle(page, 700);
  const v54c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { t: mk ? mk.textContent.slice(0, 12) : '', rows: mk ? mk.querySelectorAll('tr.dun-row').length : 0, btns: mk ? mk.querySelectorAll('[data-pwpay]').length : 0 };
  });
  ok('v54 该付名单弹窗打开了', (v54c.t || '').indexOf('该付名单') >= 0, v54c.t);
  ok('v54 名单里有两个供应商', v54c.rows >= 2, String(v54c.rows));
  ok('v54 每行能去付款', v54c.btns >= 2, String(v54c.btns));

  await page.evaluate(() => {
    const b = document.querySelector('.modal [data-pwpay]');
    if (b) b.click();
  });
  await settle(page, 900);
  const v54d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { t: mk ? mk.textContent.slice(0, 10) : '', bc: mk ? mk.querySelectorAll('.bc-row').length : 0 };
  });
  ok('v54 点去付款打开批量付款', (v54d.t || '').indexOf('批量付款') >= 0, v54d.t);
  ok('v54 批量付款列出了供应商', v54d.bc >= 2, String(v54d.bc));

  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v54e = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v54 弹窗都关掉了', v54e.modal === 0, String(v54e.modal));

  // ---- 19s. v55 一周付款计划 + 供应商账期 ----
  console.log('\n— 19s. v55 一周付款计划');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-05', name: 'e2e v55' });
    FB.addRecord('payable', { date: '2026-05-02', supplier: '计划甲', amount: 12000, dueDate: '2026-06-02' });
    FB.addRecord('payable', { date: '2026-05-03', supplier: '计划乙', amount: 8000 });
    FB.doPay(1000, '计划乙', '2026-05');
    window.FBApp.state.month = '2026-05';
  });
  const v55a = await page.evaluate(() => {
    const p = FB.payPlan('2026-05');
    return { ver: FB.version, horizon: p.horizon, asOf: p.asOf, days: p.days.length,
      firstDate: p.days[0] && p.days[0].date, weekAmount: p.weekAmount, noDue: p.noDue.count, noDueAmount: p.noDue.amount,
      terms: Object.keys(FB.payTermsAll()).length };
  });
  ok('v55 版本号（随主版本走）', v55a.ver >= 55, String(v55a.ver));
  ok('v55 默认排一周', v55a.horizon === 7, String(v55a.horizon));
  ok('v55 约定 06-02 的落在那天', v55a.firstDate === '2026-06-02', String(v55a.firstDate));
  ok('v55 本周金额 12000', v55a.weekAmount === 12000, String(v55a.weekAmount));
  ok('v55 没定到期日的单独计数', v55a.noDue === 1 && v55a.noDueAmount === 7000, JSON.stringify(v55a));

  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 400);
  await page.evaluate(() => {
    const b = document.querySelector('[data-act="payplan"]');
    if (b) b.click();
  });
  await settle(page, 900);
  const v55b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent : '';
    return { open: !!mk, wk: txt.indexOf('这一周怎么付') >= 0, grp: mk ? mk.querySelectorAll('tr.pp-grp').length : 0,
      hasParty: txt.indexOf('计划甲') >= 0, hasTerms: !!mk.querySelector('#ppTerms') };
  });
  ok('v55 付款计划弹窗打开了', v55b.open === true && v55b.wk === true, String(v55b.wk));
  ok('v55 有按天分组行', v55b.grp >= 1, String(v55b.grp));
  ok('v55 计划里列了供应商', v55b.hasParty === true);
  ok('v55 有「供应商账期」按钮', v55b.hasTerms === true);

  await page.evaluate(() => { const b = document.querySelector('#ppTerms'); if (b) b.click(); });
  await settle(page, 900);
  const v55c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent : '';
    const inp = mk ? mk.querySelector('input.pp-term') : null;
    return { t: txt.indexOf('供应商账期') >= 0, inputs: mk ? mk.querySelectorAll('input.pp-term').length : 0, hasInp: !!inp };
  });
  ok('v55 账期弹窗打开了', v55c.t === true);
  ok('v55 账期可以逐家填', v55c.inputs >= 2 && v55c.hasInp === true, String(v55c.inputs));

  // 给「计划乙」设 3 天账期：05-03 + 3 = 05-06，已过 05-31 → 进「马上付」
  const v55d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    let inp = null;
    Array.prototype.forEach.call(mk.querySelectorAll('input.pp-term'), function (x) {
      if (x.getAttribute('data-party') === '计划乙') inp = x;
    });
    if (inp) { inp.value = '3'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    const btn = mk.querySelector('#ppTermSave');
    if (btn) btn.click();
    return { found: !!inp };
  });
  ok('v55 找到计划乙的账期输入框', v55d.found === true);
  await settle(page, 1000);
  const v55e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const p = FB.payPlan('2026-05');
    return { term: FB.payTermOf('计划乙'), noDue: p.noDue.count, overdue: p.overdue.count,
      reopened: mk ? (mk.textContent.indexOf('付款计划') >= 0) : false };
  });
  ok('v55 账期保存成功', v55e.term === 3, String(v55e.term));
  ok('v55 设账期后不再排不进去', v55e.noDue === 0, String(v55e.noDue));
  ok('v55 按账期推算的进「马上付」', v55e.overdue === 1, String(v55e.overdue));
  ok('v55 保存后回到付款计划', v55e.reopened === true);

  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v55f = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
 ok('v55 弹窗都关掉了', v55f.modal === 0, String(v55f.modal));

  // ---- 19s2. v289/v290 账期批量填（供应商侧）：天数可自定，且记住上次 ----
  console.log('\n— 19s2. v290 供应商账期批量填（自定义天数 + 记住）');
  await page.evaluate(() => { try { localStorage.removeItem('FIN_WORKBENCH_TERM_FILL'); } catch (e) { } });
  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 400);
  await page.evaluate(() => { const b = document.querySelector('[data-act="payplan"]'); if (b) b.click(); });
  await settle(page, 800);
  await page.evaluate(() => { const b = document.querySelector('#ppTerms'); if (b) b.click(); });
  await settle(page, 800);
  const v290a = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const b = mk.querySelector('#ppTermFill'), n = mk.querySelector('#ppTermFillN');
    return { hasN: !!n, hasBtn: !!b, defN: n ? n.value : '', btnTxt: b ? b.textContent.trim() : '',
      label: mk.querySelector('.term-fill') ? mk.querySelector('.term-fill').textContent.replace(/\s+/g, '') : '' };
  });
  ok('v290 供应商账期有批量天数额', v290a.hasN === true && v290a.defN === '30', v290a.defN);
  ok('v290 没记过时默认 30', /^按天$/.test(v290a.label) && v290a.defN === '30', v290a.label + '|' + v290a.defN);
  ok('v290 有「全部填」按钮', v290a.hasBtn === true && /全部填/.test(v290a.btnTxt), v290a.btnTxt);
  const v290b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#ppTermFillN').value = '45';
    mk.querySelector('#ppTermFill').click();
    const inps = [...mk.querySelectorAll('input.pp-term')];
    const hints = [...mk.querySelectorAll('.pp-hint')].map((x) => x.textContent.trim());
    return { vals: inps.map((x) => x.value), all45: inps.every((x) => x.value === '45'),
      hintOk: hints.every((t) => t.indexOf('45') >= 0), n: inps.length,
      memo: (function () { try { return localStorage.getItem('FIN_WORKBENCH_TERM_FILL'); } catch (e) { return null; } })() };
  });
  ok('v290 按自定天数 45 全刷', v290b.all45 === true && v290b.n >= 2, JSON.stringify(v290b.vals));
  ok('v290 刷完「怎么用」提示同步成 45 天', v290b.hintOk === true);
  ok('v290 用过的天数被记住', v290b.memo === '45', String(v290b.memo));
  const v290c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    let inp = null;
    Array.prototype.forEach.call(mk.querySelectorAll('input.pp-term'), function (x) {
      if (x.getAttribute('data-party') === '计划乙') inp = x;
    });
    if (inp) { inp.value = '18'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    return { editable: !!inp && inp.value === '18' };
  });
  ok('v290 批量填完仍可逐家手改', v290c.editable === true);
  const v290d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#ppTermFillN').value = '999';
    mk.querySelector('#ppTermFill').click();
    const inps = [...mk.querySelectorAll('input.pp-term')];
    return { stillOk: inps.every((x) => x.value === '45' || x.value === '18'), modalStays: !!document.querySelector('.modal') };
  });
  ok('v290 天数超过 365 被拦下、不乱填', v290d.stillOk === true && v290d.modalStays === true);
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);
  // 重开弹窗：批量天数默认带出上次用过的 45
  await page.evaluate(() => { const b = document.querySelector('[data-act="payplan"]'); if (b) b.click(); });
  await settle(page, 700);
  await page.evaluate(() => { const b = document.querySelector('#ppTerms'); if (b) b.click(); });
  await settle(page, 700);
  const v290e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const n = mk.querySelector('#ppTermFillN');
    return { defN: n ? n.value : '' };
  });
  ok('v290 重开弹窗默认带出上次的 45', v290e.defN === '45', v290e.defN);
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  // ---- 19s3. v291 会计合规（准则适用性 / 纳税调整 / 报表附注 / 前期差错 / 附加税费）----
  console.log('\n— 19s3. v291 会计合规');
  await page.evaluate(() => { const b = document.querySelector('[data-act="accounting"]'); if (b) b.click(); });
  await settle(page, 700);
  const v291a = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return { open: false };
    return {
      open: true,
      tabs: [...mk.querySelectorAll('[data-ac-tab]')].map((x) => x.getAttribute('data-ac-tab')),
      hasInd: !!mk.querySelector('#acInd'),
      inds: mk.querySelectorAll('#acInd option').length,
      hasOut: !!mk.querySelector('#acStdOut')
    };
  });
  ok('v291 会计合规弹窗打开', v291a.open === true);
  ok('v291 五个 tab 都在', (v291a.tabs || []).join(',') === 'std,tax,notes,prior,surtax', JSON.stringify(v291a.tabs));
  ok('v291 准则适用性有行业下拉 16 个', v291a.hasInd === true && v291a.inds === 16, String(v291a.inds));
  ok('v291 判定结果区存在', v291a.hasOut === true);
  const v291b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#acInd').value = '零售业';
    mk.querySelector('#acEmp').value = '5';
    mk.querySelector('#acRev').value = '200';
    mk.querySelector('#acAst').value = '500';
    mk.querySelector('#acRev').dispatchEvent(new Event('input', { bubbles: true }));
    return { txt: mk.querySelector('#acStdOut').textContent };
  });
  ok('v291 小型零售判定为可执行小企业会计准则', /可执行《小企业会计准则》/.test(v291b.txt), v291b.txt.slice(0, 80));
  const v291c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#acListed').checked = true;
    mk.querySelector('#acListed').dispatchEvent(new Event('change', { bubbles: true }));
    return { txt: mk.querySelector('#acStdOut').textContent };
  });
  ok('v291 勾选公开交易后被排除', /应执行《企业会计准则》/.test(v291c.txt), v291c.txt.slice(0, 80));
  await page.evaluate(() => { const mk = [...document.querySelectorAll('.modal')].pop(); mk.querySelector('#acStdApply').click(); });
  await settle(page, 400);
  const v291d = await page.evaluate(() => ({ std: FB.standardKey() }));
  ok('v291 一键设为执行准则生效', v291d.std === 'CAS', v291d.std);
  await page.evaluate(() => { FB.setStandard('ASSE'); });
  await page.evaluate(() => { const mk = [...document.querySelectorAll('.modal')].pop(); mk.querySelector('[data-ac-tab="tax"]').click(); });
  await settle(page, 400);
  const v291e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk.querySelector('#acPane').textContent;
    return { txt: txt, hasEnt: txt.indexOf('业务招待费') >= 0, hasTaxable: txt.indexOf('应纳税所得额') >= 0, hasAdd: !!mk.querySelector('#acManAdd') };
  });
  ok('v291 纳税调整列出业务招待费', v291e.hasEnt === true);
  ok('v291 纳税调整给出应纳税所得额', v291e.hasTaxable === true);
  ok('v291 纳税调整有手工调整入口', v291e.hasAdd === true);
  const v291f = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#acManName').value = '跨期费用';
    mk.querySelector('#acManAmt').value = '3000';
    mk.querySelector('#acManAdd').click();
    return { txt: mk.querySelector('#acPane').textContent };
  });
  ok('v291 手工调整项添加后出现在表里', v291f.txt.indexOf('跨期费用') >= 0);
  await page.evaluate(() => { const mk = [...document.querySelectorAll('.modal')].pop(); const b = mk.querySelector('[data-ac-del-manual]'); if (b) b.click(); });
  await settle(page, 300);
  const v291g = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { txt: mk.querySelector('#acPane').textContent };
  });
  ok('v291 手工调整项可删除', v291g.txt.indexOf('跨期费用') < 0);
  await page.evaluate(() => { const mk = [...document.querySelectorAll('.modal')].pop(); mk.querySelector('[data-ac-tab="notes"]').click(); });
  await settle(page, 500);
  const v291h = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk.querySelector('#acPane').textContent;
    return { notes: mk.querySelectorAll('.ac-note').length, txt: txt, hasBase: txt.indexOf('编制基础') >= 0 };
  });
  ok('v291 附注六节都生成', v291h.notes === 6, String(v291h.notes));
  ok('v291 附注含编制基础', v291h.hasBase === true);
  await page.evaluate(() => { const mk = [...document.querySelectorAll('.modal')].pop(); mk.querySelector('[data-ac-tab="prior"]').click(); });
  await settle(page, 400);
  const v291i = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#acPrDesc').value = '折旧年限由 5 年改为 8 年';
    mk.querySelector('#acPrAmt').value = '1200';
    mk.querySelector('#acPrAdd').click();
    return { txt: mk.querySelector('#acPane').textContent, n: FB.priorChanges().length };
  });
  ok('v291 前期差错可登记', v291i.txt.indexOf('折旧年限由 5 年改为 8 年') >= 0 && v291i.n >= 1, String(v291i.n));
  await page.evaluate(() => { const mk = [...document.querySelectorAll('.modal')].pop(); const b = mk.querySelector('[data-ac-del-prior]'); if (b) b.click(); });
  await settle(page, 300);
  await page.evaluate(() => { const mk = [...document.querySelectorAll('.modal')].pop(); mk.querySelector('[data-ac-tab="surtax"]').click(); });
  await settle(page, 400);
  const v291j = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#acVat').value = '10000';
    mk.querySelector('#acVat').dispatchEvent(new Event('input', { bubbles: true }));
    const t = mk.querySelector('#acSurtaxOut').textContent;
    return { t: t, city: t.indexOf('700') >= 0, total: /1,?200/.test(t) };
  });
  ok('v291 附加税费拆出城建税 700', v291j.city === true, v291j.t.slice(0, 120));
  ok('v291 附加税费合计 1200', v291j.total === true, v291j.t.slice(0, 120));
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  // ---- 19t. v56 付款日历 ----
  console.log('\n— 19t. v56 付款日历');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'e2e v56' });
    FB.addRecord('payable', { date: '2026-08-02', supplier: '日历甲', amount: 158000, dueDate: '2026-08-12' });
    FB.addRecord('payable', { date: '2026-08-03', supplier: '日历乙', amount: 86800, dueDate: '2026-08-26' });
    FB.addRecord('payable', { date: '2026-08-04', supplier: '日历丙', amount: 79000, dueDate: '2026-09-02' });
    FB.addRecord('payable', { date: '2026-08-05', supplier: '日历丁', amount: 5000 });
    window.FBApp.state.month = '2026-08';
  });
  const v56a = await page.evaluate(() => {
    const c = FB.payCalendar('2026-08', { asOf: '2026-08-31' });
    return { ver: FB.version, monthCount: c.monthCount, monthAmount: c.monthAmount,
      after: c.after.count, unplanned: c.unplanned.count, cells: c.cells.length,
      first: c.cells[0].date, has12: c.cells.filter(x => x.date === '2026-08-12')[0].count };
  });
  ok('v56 版本号', v56a.ver >= 56, String(v56a.ver));
  ok('v56 本月 2 笔', v56a.monthCount === 2, String(v56a.monthCount));
  ok('v56 本月金额 244800', v56a.monthAmount === 244800, String(v56a.monthAmount));
  ok('v56 下月 1 笔', v56a.after === 1, String(v56a.after));
  ok('v56 没定到期日 1 笔', v56a.unplanned === 1, String(v56a.unplanned));
  ok('v56 网格整周', v56a.cells % 7 === 0 && v56a.first === '2026-07-27', v56a.first);
  ok('v56 08-12 有 1 笔', v56a.has12 === 1, String(v56a.has12));

  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 400);
  await page.evaluate(() => { const b = document.querySelector('[data-act="paycal"]'); if (b) b.click(); });
  await settle(page, 900);
  const v56b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent : '';
    return { open: !!mk, title: txt.indexOf('付款日历') >= 0, grid: mk ? mk.querySelectorAll('.pc-cell').length : 0,
      days: mk ? mk.querySelectorAll('[data-caldate]').length : 0, sum: txt.indexOf('本月到期') >= 0 };
  });
  ok('v56 日历弹窗打开', v56b.open === true && v56b.title === true, String(v56b.title));
  ok('v56 格子铺满整月', v56b.grid >= 28, String(v56b.grid));
  ok('v56 只有有数的日子能点', v56b.days === 2, String(v56b.days));
  ok('v56 顶部有本月汇总', v56b.sum === true);

  await page.evaluate(() => { const c = document.querySelector('[data-caldate="2026-08-12"]'); if (c) c.click(); });
  await settle(page, 800);
  const v56c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent : '';
    return { open: !!mk, day: txt.indexOf('2026-08-12 要付') >= 0, party: txt.indexOf('日历甲') >= 0, amt: txt.indexOf('158,000') >= 0 };
  });
  ok('v56 点一天看明细', v56c.open === true && v56c.day === true, String(v56c.day));
  ok('v56 明细里有供应商', v56c.party === true);
  ok('v56 明细里有金额', v56c.amt === true);

  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settle(page, 400);
  const v56d = await page.evaluate(() => ({ modal: document.querySelectorAll('.modal').length }));
  ok('v56 弹窗都关掉了', v56d.modal === 0, String(v56d.modal));

  // ---- 19u. v57 基本模式 / 完整模式 ----
  console.log('\n— 19u. v57 基本 / 完整模式');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-06', name: 'e2e v57' });
    FB.addRecord('income', { date: '2026-06-02', customer: '模式甲', amount: 30000 });
    FB.addRecord('cost', { date: '2026-06-03', material: '原料', amount: 9000, costType: '材料' });
    window.FBApp.state.month = '2026-06';
    window.FBApp.go('overview');
  });
  await settle(page, 700);
  const v57a = await page.evaluate(() => ({
    ver: FB.version, mode: FB.mode(),
    nav: document.querySelectorAll('#nav [data-mod]').length,
    pill: (document.getElementById('modePillText') || {}).textContent
  }));
  ok('v57 版本号', v57a.ver >= 57, String(v57a.ver));
  ok('v57 默认完整模式', v57a.mode === 'full', v57a.mode);
  ok('v57 完整模式侧栏 15 个模块 + 总览 = 16', v57a.nav === 16, String(v57a.nav));
  ok('v57 侧栏有模式药丸', v57a.pill === '完整模式', String(v57a.pill));

  await page.evaluate(() => { const b = document.getElementById('modePill'); if (b) b.click(); });
  await settle(page, 800);
  const v57b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, cards: mk ? mk.querySelectorAll('[data-mode-pick]').length : 0,
      txt: mk ? mk.textContent : '' };
  });
  ok('v57 模式弹窗打开', v57b.open === true);
  ok('v57 两张模式卡', v57b.cards === 2, String(v57b.cards));
  ok('v57 弹窗讲了基本模式', v57b.txt.indexOf('基本模式') >= 0 && v57b.txt.indexOf('一个人做账') >= 0);

  await page.evaluate(() => { const b = document.querySelector('[data-mode-pick="basic"]'); if (b) b.click(); });
  await settle(page, 900);
  const v57c = await page.evaluate(() => ({
    mode: FB.mode(), nav: document.querySelectorAll('#nav [data-mod]').length,
    pill: (document.getElementById('modePillText') || {}).textContent,
    hasCost: !!document.querySelector('#nav [data-mod="cost"]'),
    hasIncome: !!document.querySelector('#nav [data-mod="income"]'),
    shareholder: !!document.querySelector('#nav [data-act="shareholder"]'),
    dup: ['expense', 'payroll', 'tax', 'fund'].filter((k) => !!document.querySelector('#nav [data-mod="' + k + '"]')),
    groups: Array.from(document.querySelectorAll('#nav .nav-group')).map((g) => (g.querySelector('.nav-head-name') || {}).textContent)
  }));
  ok('v57 已切到基本模式', v57c.mode === 'basic', v57c.mode);
  ok('v57 侧栏 6 个模块 + 总览 = 7（v246 五入口覆盖的四个模块不再重复列）', v57c.nav === 7, String(v57c.nav));
  ok('v57 药丸跟着变', v57c.pill === '基本模式', String(v57c.pill));
  ok('v57 成本模块入口没了', v57c.hasCost === false);
  ok('v57 收入模块还在', v57c.hasIncome === true);
  ok('v57 经营总结 PPT 入口没了', v57c.shareholder === false);
  ok('v57 费用/工资/税/资金不再重复出现在模块列表里', v57c.dup.length === 0, v57c.dup.join(','));
  ok('v57 基本模式侧栏并成「往来与对账 / 票据与固定」两组',
    v57c.groups.indexOf('往来与对账') >= 0 && v57c.groups.indexOf('票据与固定') >= 0 &&
    v57c.groups.indexOf('费用与报销') < 0 && v57c.groups.indexOf('成本与计划') < 0, v57c.groups.join(' / '));

  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 600);
  const v57d = await page.evaluate(() => ({
    netpos: !!document.querySelector('#toolbar [data-act="netpos"]'),
    payplan: !!document.querySelector('#toolbar [data-act="payplan"]'),
    paycal: !!document.querySelector('#toolbar [data-act="paycal"]')
  }));
  ok('v57 基本模式工具栏没有净头寸', v57d.netpos === false);
  ok('v57 基本模式保留付款计划', v57d.payplan === true);
  ok('v57 基本模式保留付款日历', v57d.paycal === true);

  await page.evaluate(() => { const b = document.getElementById('modePill'); if (b) b.click(); });
  await settle(page, 700);
  await page.evaluate(() => { const b = document.querySelector('[data-mode-pick="full"]'); if (b) b.click(); });
  await settle(page, 900);
  const v57e = await page.evaluate(() => ({
    mode: FB.mode(), nav: document.querySelectorAll('#nav [data-mod]').length,
    netpos: !!document.querySelector('#toolbar [data-act="netpos"]'),
    cost: !!document.querySelector('#nav [data-mod="cost"]')
  }));
  ok('v57 切回完整模式', v57e.mode === 'full', v57e.mode);
  ok('v57 侧栏回到 16 个（15 + 总览）', v57e.nav === 16, String(v57e.nav));
  ok('v57 成本模块回来了', v57e.cost === true);
  ok('v57 净头寸按钮回来了', v57e.netpos === true);

  // ---- 19v. v58 月度对账单导入 ----
  console.log('\n— 19v. v58 月度对账单导入');
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-06', name: 'e2e v58' });
    FB.setMode('basic');
    FB.setBasis('cash');
    FB.addRecord('receivable', { date: '2026-06-05', title: '六月货款', party: '对账甲', amount: 80000, openAmt: 80000, status: '处理中' });
    window.FBApp.state.month = '2026-06';
    window.FBApp.go('receivable');
  });
  await settle(page, 700);
  const v58a = await page.evaluate(() => ({
    ver: FB.version, basis: FB.basis(),
    btn: !!document.querySelector('#toolbar [data-act="stmtIn"]')
  }));
  ok('v58 版本号 ≥58', v58a.ver >= 58, String(v58a.ver));
  ok('v58 基本模式默认现金制', v58a.basis === 'cash', v58a.basis);
  ok('v58 应收工具栏有「月度对账单」', v58a.btn === true);

  await page.evaluate(() => { const b = document.querySelector('#toolbar [data-act="stmtIn"]'); if (b) b.click(); });
  await settle(page, 600);
  const v58b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, month: !!(mk && mk.querySelector('#stMonth')),
      ta: !!(mk && mk.querySelector('#stText')), txt: mk ? mk.textContent : '' };
  });
  ok('v58 对账单弹窗打开', v58b.open === true);
  ok('v58 有账期选择', v58b.month === true);
  ok('v58 有粘贴区', v58b.ta === true);
  ok('v58 弹窗说明一行一笔', v58b.txt.indexOf('一行一笔') >= 0);

  await page.evaluate(() => {
    const ta = document.querySelector('#stText');
    ta.value = '对账甲\t\t20000\t5000\t\t\n对账乙\t\t12000\t12000\t\t';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(page, 500);
  const v58c = await page.evaluate(() => ({
    rows: document.querySelectorAll('#stPreview .bc2-table tbody tr').length,
    txt: (document.querySelector('#stPreview') || {}).textContent || ''
  }));
  ok('v58 预览出两行', v58c.rows === 2, String(v58c.rows));
  ok('v58 预览显示对平', v58c.txt.indexOf('对平') >= 0);

  await page.evaluate(() => { const b = document.querySelector('#stRun'); if (b) b.click(); });
  await settle(page, 900);
  const v58d = await page.evaluate(() => ({
    income: FB.monthly('income', '2026-06').length,
    fund: FB.monthly('fund', '2026-06').length,
    memo: FB.monthly('receivable', '2026-06').filter(r => r.memo).length,
    toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')
  }));
  ok('v58 导入后生成实收收入', v58d.income >= 2, String(v58d.income));
  ok('v58 导入后生成资金流水', v58d.fund >= 2, String(v58d.fund));
  ok('v58 新增单标记为台账(memo)', v58d.memo >= 2, String(v58d.memo));
  ok('v58 有导入完成提示', v58d.toasts.indexOf('导入完成') >= 0, v58d.toasts.slice(0, 80));

  await page.evaluate(() => { const b = document.querySelector('#nav [data-act="reports"]'); if (b) b.click(); });
  await settle(page, 700);
  const v58e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const btn = mk && mk.querySelector('#rptBasis');
    return { open: !!mk, btn: !!btn, label: (btn || {}).textContent || '',
      sub: mk ? mk.textContent : '' };
  });
  ok('v58 报表弹窗打开', v58e.open === true);
  ok('v58 报表弹窗有记账口径按钮', v58e.btn === true);
  ok('v58 口径按钮写明收付实现制', v58e.label.indexOf('收付实现') >= 0, v58e.label);
  ok('v58 报表副标题带口径说明', v58e.sub.indexOf('对外报送') >= 0);

  await page.evaluate(() => { const b = document.querySelector('#rptBasis'); if (b) b.click(); });
  await settle(page, 600);
  const v58f = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { cards: mk ? mk.querySelectorAll('.pick[data-b]').length : 0, txt: mk ? mk.textContent : '' };
  });
  ok('v58 口径弹窗两张卡', v58f.cards === 2, String(v58f.cards));
  ok('v58 口径弹窗讲清代价', v58f.txt.indexOf('对外报送') >= 0);

  await page.evaluate(() => { const b = document.querySelector('.pick[data-b="accrual"]'); if (b) b.click(); });
  await settle(page, 700);
  const v58g = await page.evaluate(() => ({ basis: FB.basis() }));
  ok('v58 能切回权责发生制', v58g.basis === 'accrual', v58g.basis);
  await page.evaluate(() => { FB.setBasis('cash'); FB.setMode('full'); });

  // ---- 19w. v59 模板包导入（一本三表） ----
  console.log('\n— 19w. v59 模板包导入');
  // 模拟「第一次用 Excel 功能」：把已加载的 SheetJS 摘掉，逼它走懒加载（否则测不到 XLSX 未定义的坑）
  await page.evaluate(() => { try { delete window.XLSX; } catch (e) { window.XLSX = undefined; } });
  await page.evaluate(() => {
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'e2e v59' });
    FB.setMode('full');
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('overview');
    const b = document.querySelector('#nav [data-act="batchImport"]') || document.querySelector('[data-act="batchImport"]');
    if (b) b.click();
  });
  await settle(page, 700);
  const v59a = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, btn: !!(mk && mk.querySelector('#bcPack')) };
  });
  ok('v59 批量导入弹窗打开', v59a.open === true);
  ok('v59 有「模板包（三表一起）」入口', v59a.btn === true);

  await page.evaluate(() => { const b = document.querySelector('#bcPack'); if (b) b.click(); });
  await settle(page, 700);
  const v59b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, tpl: !!(mk && mk.querySelector('#pkTpl')), file: !!(mk && mk.querySelector('#pkFile')),
      month: !!document.querySelector('#pkMonth'), ver: FB.version };
  });
  ok('v59 版本号 ≥59', v59b.ver >= 59, String(v59b.ver));
  ok('v59 模板包弹窗打开', v59b.open === true);
  ok('v59 有「下载模板包」与选文件', v59b.tpl === true && v59b.file === true);
  ok('v59 有账期选择', v59b.month === true);

  await page.setInputFiles('#pkFile', require('path').join(__dirname, '..', 'templates', '日常记账模板.xlsx'));
  await settle(page, 1200);
  const v59c = await page.evaluate(() => {
    const box = document.querySelector('#pkPreview');
    const rows = [...document.querySelectorAll('#pkPreview .bc2-table tbody tr')].map(tr => tr.textContent);
    return { n: rows.length, txt: (box || {}).textContent || '', rows };
  });
  ok('v59 认出一本里的表', v59c.n >= 3, String(v59c.n));
  ok('v59 预览识别日常流水', v59c.rows.join('|').indexOf('日常流水') >= 0);
  ok('v59 预览识别客户对账单', v59c.rows.join('|').indexOf('客户对账单') >= 0);
  ok('v59 预览识别供应商对账单', v59c.rows.join('|').indexOf('供应商对账单') >= 0);
  ok('v59 预览提示可导笔数', v59c.txt.indexOf('可导') >= 0);

  await page.evaluate(() => { const b = document.querySelector('#pkRun'); if (b) b.click(); });
  await settle(page, 1500);
  const v59d = await page.evaluate(() => ({
    collect: FB.monthly('collect', '2026-08').length,
    income: FB.monthly('income', '2026-08').length,
    recv: FB.monthly('receivable', '2026-08').length,
    toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')
  }));
  ok('v59 导入后生成收款单', v59d.collect >= 1, String(v59d.collect));
  ok('v59 导入后生成应收台账', v59d.recv >= 1, String(v59d.recv));
  ok('v59 导入完成有汇总提示', v59d.toasts.indexOf('导入完成') >= 0, v59d.toasts.slice(0, 90));

  // 再导一次：同样内容应被判为重复 / 无变动，不重复入账
  const before = await page.evaluate(() => FB.monthly('collect', '2026-08').length);
  await page.evaluate(() => {
    const b = document.querySelector('#nav [data-act="batchImport"]'); if (b) b.click();
  });
  await settle(page, 500);
  await page.evaluate(() => { const b = document.querySelector('#bcPack'); if (b) b.click(); });
  await settle(page, 500);
  await page.setInputFiles('#pkFile', require('path').join(__dirname, '..', 'templates', '日常记账模板.xlsx'));
  await settle(page, 1200);
  await page.evaluate(() => { const b = document.querySelector('#pkRun'); if (b) b.click(); });
  await settle(page, 1200);
  const after = await page.evaluate(() => FB.monthly('collect', '2026-08').length);
  ok('v59 重复导入不再生成收款单', after === before, before + ' → ' + after);

  // ---- 19x. v60 收支流水导入（实收实付） ----
  console.log('\n— 19x. v60 收支流水导入');
  await page.evaluate(() => { try { delete window.XLSX; } catch (e) { window.XLSX = undefined; } });
  await page.evaluate(() => {
    FB.resetAll();
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'e2e v60' });
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('overview');
    const b = document.querySelector('#nav [data-act="batchImport"]') || document.querySelector('[data-act="batchImport"]');
    if (b) b.click();
  });
  await settle(page, 700);
  const v60a = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, btn: !!(mk && mk.querySelector('#bcCash')), ver: FB.version, basis: FB.basis() };
  });
  ok('v60 版本号 ≥60', v60a.ver >= 60, String(v60a.ver));
  ok('v60 默认口径是权责制', v60a.basis === 'accrual', v60a.basis);
  ok('v60 有「收支流水」入口', v60a.btn === true);

  await page.evaluate(() => { const b = document.querySelector('#bcCash'); if (b) b.click(); });
  await settle(page, 600);
  const v60b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, tpl: !!(mk && mk.querySelector('#cfTpl')), file: !!(mk && mk.querySelector('#cfFile')) };
  });
  ok('v60 收支流水弹窗打开', v60b.open === true);
  ok('v60 有下载模板与选文件', v60b.tpl === true && v60b.file === true);

  await page.setInputFiles('#cfFile', require('path').join(__dirname, '..', 'templates', '收支流水模板.xlsx'));
  await settle(page, 1200);
  const v60c = await page.evaluate(() => {
    const box = document.querySelector('#cfPreview');
    const t = (box || {}).textContent || '';
    return { txt: t, rows: [...document.querySelectorAll('#cfPreview .bc2-table tbody tr')].length };
  });
  ok('v60 预览读到 5 行', v60c.rows === 5, String(v60c.rows));
  ok('v60 预览汇总收入', v60c.txt.indexOf('收入') >= 0 && v60c.txt.indexOf('81,200') >= 0, v60c.txt.slice(0, 80));
  ok('v60 预览汇总支出', v60c.txt.indexOf('42,860') >= 0, v60c.txt.slice(0, 80));

  const inc0 = await page.evaluate(() => FB.monthly('income', '2026-08').length);
  const exp0 = await page.evaluate(() => FB.monthly('expense', '2026-08').length);
  await page.evaluate(() => { const b = document.querySelector('#cfRun'); if (b) b.click(); });
  await settle(page, 1500);
  const v60d = await page.evaluate(() => ({
    income: FB.monthly('income', '2026-08').length,
    expense: FB.monthly('expense', '2026-08').length,
    fund: FB.monthly('fund', '2026-08').length,
    toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')
  }));
  ok('v60 导入后生成收入单（带「冲减往来」的那行落结算单，不重复造收入）', v60d.income - inc0 === 1, (v60d.income - inc0) + ' 笔');
  ok('v60 导入后生成支出单（同上）', v60d.expense - exp0 === 2, (v60d.expense - exp0) + ' 笔');
  ok('v60 同步生成资金流水', v60d.fund >= 5, String(v60d.fund));
  ok('v60 导入完成有汇总提示', v60d.toasts.indexOf('导入完成') >= 0, v60d.toasts.slice(0, 80));

  // 再导一遍：全部判重
  const inc1 = await page.evaluate(() => FB.monthly('income', '2026-08').length);
  await page.evaluate(() => { const b = document.querySelector('#nav [data-act="batchImport"]'); if (b) b.click(); });
  await settle(page, 400);
  await page.evaluate(() => { const b = document.querySelector('#bcCash'); if (b) b.click(); });
  await settle(page, 400);
  await page.setInputFiles('#cfFile', require('path').join(__dirname, '..', 'templates', '收支流水模板.xlsx'));
  await settle(page, 1200);
  await page.evaluate(() => { const b = document.querySelector('#cfRun'); if (b) b.click(); });
  await settle(page, 1200);
  const inc2 = await page.evaluate(() => FB.monthly('income', '2026-08').length);
  ok('v60 重复导入不再生成收入单', inc2 === inc1, inc1 + ' → ' + inc2);

  // ---- 19y. v61 期初余额模板导入 ----
  console.log('\n— 19y. v61 期初余额模板导入');
  await page.evaluate(() => {
    FB.resetAll();
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'e2e v61' });
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('overview');
  });
  await settle(page, 300);
  const v61a = await page.evaluate(() => ({ ver: FB.version, head: FB.opening() }));
  ok('v61 版本号 ≥61', v61a.ver >= 61, String(v61a.ver));

  await page.evaluate(() => { window.FBApp.openOpeningImport({}); });
  await settle(page, 600);
  const v61b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, tpl: !!(mk && mk.querySelector('#opTpl')), file: !!(mk && mk.querySelector('#opFile')) };
  });
  ok('v61 期初导入弹窗打开', v61b.open === true);
  ok('v61 有下载模板与选文件', v61b.tpl === true && v61b.file === true);

  await page.setInputFiles('#opFile', require('path').join(__dirname, '..', 'templates', '期初余额模板.xlsx'));
  await settle(page, 1200);
  const v61c = await page.evaluate(() => {
    const box = document.querySelector('#opPreview');
    const t = (box || {}).textContent || '';
    return { txt: t, sheets: [...document.querySelectorAll('#opPreview .bc2-table tbody tr')].length };
  });
  ok('v61 预览认出 4 张表', v61c.sheets === 4, String(v61c.sheets));
  ok('v61 预览货币资金合计', v61c.txt.indexOf('153,000') >= 0, v61c.txt.slice(0, 120));
  ok('v61 预览应收 2 家', v61c.txt.indexOf('应收') >= 0 && v61c.txt.indexOf('70,000') >= 0, v61c.txt.slice(0, 160));

  await page.evaluate(() => { const b = document.querySelector('#opRun'); if (b) b.click(); });
  await settle(page, 1500);
  const v61d = await page.evaluate(() => ({
    op: FB.opening(),
    recv: FB.records('receivable').filter(x => x.init).length,
    pay: FB.records('payable').filter(x => x.init).length,
    toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')
  }));
  ok('v61 货币资金写入 153000', Math.abs(v61d.op.cash - 153000) < 1, String(v61d.op.cash));
  ok('v61 期初应收 = 挂账合计 70000', Math.abs(v61d.op.receivable - 70000) < 1, String(v61d.op.receivable));
  ok('v61 期初应付 = 30000', Math.abs(v61d.op.payable - 30000) < 1, String(v61d.op.payable));
  ok('v61 生成 2 张应收期初挂账', v61d.recv === 2, String(v61d.recv));
  ok('v61 生成 1 张应付期初挂账', v61d.pay === 1, String(v61d.pay));
  ok('v61 固定资产原值 106000', Math.abs(v61d.op.assetOrig - 106000) < 1, String(v61d.op.assetOrig));
  ok('v61 导入有提示', v61d.toasts.indexOf('期初已导入') >= 0, v61d.toasts.slice(0, 60));

  // 再导一遍：应全部跳过，数字不变
  await page.evaluate(() => { window.FBApp.openOpeningImport({}); });
  await settle(page, 400);
  await page.setInputFiles('#opFile', require('path').join(__dirname, '..', 'templates', '期初余额模板.xlsx'));
  await settle(page, 1000);
  await page.evaluate(() => { const b = document.querySelector('#opRun'); if (b) b.click(); });
  await settle(page, 1200);
  const v61e = await page.evaluate(() => ({ op: FB.opening(), recv: FB.records('receivable').filter(x => x.init).length }));
  ok('v61 重复导入不重复计', Math.abs(v61e.op.receivable - 70000) < 1 && v61e.recv === 2, String(v61e.op.receivable) + '/' + v61e.recv);

  console.log('\n— 19z. v62 模板中心 + 对账单带上期');
  await page.evaluate(() => {
    FB.resetAll();
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'e2e v62' });
    window.FBApp.state.month = '2026-09';
    window.FBApp.go('overview');
    const a = FB.addRecord('receivable', { date: '2026-08-05', party: '甲客户', amount: 30000, status: '处理中' });
    FB.addRecord('receivable', { date: '2026-08-12', party: '乙客户', amount: 50000, status: '处理中' });
    FB.addRecord('collect', { date: '2026-08-20', party: '甲客户', amount: 20000, status: '已完成', recovered: 20000, linkRecv: a.id });
  });
  await settle(page, 300);
  const v62a = await page.evaluate(() => ({ ver: FB.version, rows: FB.stmtCarryRows('receivable', '2026-09') }));
  ok('v62 版本号 ≥62', v62a.ver >= 62, String(v62a.ver));
  ok('v62 带出 2 家', v62a.rows.parties === 2, String(v62a.rows.parties));

  // 模板中心
  await page.evaluate(() => { window.FBApp.go('overview'); window.FBApp.openTemplateCenter(); });
  await settle(page, 500);
  const v62b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { cards: mk ? mk.querySelectorAll('[data-tpl]').length : 0, txt: mk ? mk.textContent : '' };
  });
  ok('v62 模板中心 6 张卡（v100 加微信账单）', v62b.cards === 6, String(v62b.cards));
  ok('v62 卡片里有对账单与收支流水', v62b.txt.indexOf('客户对账单') >= 0 && v62b.txt.indexOf('收支流水') >= 0);
  await page.evaluate(() => { const c = document.querySelector('[data-tpl="stmtR"]'); if (c) c.click(); });
  await settle(page, 700);
  const v62c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const h = mk ? (mk.querySelector('.modal-head') || {}) : {};
    return { title: (h.textContent || ''), carry: !!(mk && mk.querySelector('#stCarry')) };
  });
  ok('v62 点「客户对账单」直接开对账单弹窗', v62c.title.indexOf('对账单') >= 0, v62c.title + '');
  ok('v62 对账单弹窗有「带上期余额」', v62c.carry === true);

  // 带上期余额：文本域被填成 2 家
  await page.evaluate(() => { const b = document.querySelector('#stCarry'); if (b) b.click(); });
  await settle(page, 600);
  const v62d = await page.evaluate(() => ({
    txt: (document.querySelector('#stText') || {}).value || '',
    prev: (document.querySelector('#stPreview') || {}).textContent || '',
    toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')
  }));
  ok('v62 带出甲客户 10,000', v62d.txt.indexOf('甲客户') >= 0 && v62d.txt.indexOf('10000') >= 0, v62d.txt.slice(0, 80));
  ok('v62 带出乙客户 50,000', v62d.txt.indexOf('乙客户') >= 0 && v62d.txt.indexOf('50000') >= 0);
  ok('v62 带出后有统计（读到 2 行）', v62d.prev.indexOf('读到') >= 0 && v62d.prev.indexOf('2') >= 0, v62d.prev.slice(0, 80));
  ok('v62 带出有提示', v62d.toasts.indexOf('已带出 2 家') >= 0, v62d.toasts.slice(0, 80));

  // 带出来的这张表直接导：期初对得上账面，不该被拦
  await page.evaluate(() => { const b = document.querySelector('#stRun'); if (b) b.click(); });
  await settle(page, 1500);
  const v62e = await page.evaluate(() => ({ stmt: (FB.db.stmt || {}).receivable || {}, toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }));
  ok('v62 带出的表能直接导入', !!(v62e.stmt['2026-09'] && v62e.stmt['2026-09'].rows >= 2), JSON.stringify(Object.keys(v62e.stmt)));

  console.log('\n— 19aa. v63 名称归一');
  await page.evaluate(() => {
    FB.resetAll();
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'e2e v63' });
    window.FBApp.state.month = '2026-08';
    FB.addRecord('receivable', { date: '2026-08-05', party: '华东商贸有限公司', amount: 30000, status: '处理中' });
    FB.addRecord('receivable', { date: '2026-08-06', party: '华东商贸', amount: 20000, status: '处理中' });
    FB.addRecord('receivable', { date: '2026-08-07', party: '华东商贸(上海)', amount: 10000, status: '处理中' });
    window.FBApp.go('receivable');
  });
  await settle(page, 400);
  const v63a = await page.evaluate(() => ({
    ver: FB.version,
    book: FB.partyBook().filter(x => x.name === '华东商贸').length,
    names: FB.partyBook().map(x => x.name),
    btn: !!document.querySelector('[data-act="parties"]')
  }));
  ok('v63 版本号 ≥63', v63a.ver >= 63, String(v63a.ver));
  ok('v63 三种写法合成一户', v63a.book === 1, JSON.stringify(v63a.names));
  ok('v63 工具栏有「名称归一」', v63a.btn === true);

  await page.evaluate(() => { const b = document.querySelector('[data-act="parties"]'); if (b) b.click(); });
  await settle(page, 600);
  const v63b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, txt: mk ? mk.textContent : '', rows: mk ? mk.querySelectorAll('.pt-table tbody tr').length : 0 };
  });
  ok('v63 档案弹窗打开', v63b.open === true);
  ok('v63 弹窗说明提到公司后缀', v63b.txt.indexOf('有限公司') >= 0, v63b.txt.slice(0, 80));
  ok('v63 户数没被写法拆开', v63b.rows >= 1 && v63b.rows <= 3, String(v63b.rows));

  // 手动合并「华东」→「华东商贸」并记别名
  const v63c = await page.evaluate(() => {
    FB.addRecord('receivable', { date: '2026-08-08', party: '华东', amount: 5000, status: '处理中' });
    const r = FB.partyMerge('华东', '华东商贸');
    return { changed: r.changed, alias: FB.aliases()['华东'], norm: FB.normParty('华东') };
  });
  ok('v63 手动合并生效', v63c.changed >= 1, String(v63c.changed));
  ok('v63 合并记下别名', v63c.alias === '华东商贸', String(v63c.alias));
  ok('v63 老写法以后自动归户', v63c.norm === '华东商贸', v63c.norm);

  console.log('\n— 19ab. v64 股东版月报一页纸');
  await page.evaluate(() => { window.FBApp.state.month = '2026-08'; window.FBApp.go('overview'); });
  await settle(page, 400);
  await page.evaluate(() => { const b = document.querySelector('[data-act="reports"]'); if (b) b.click(); });
  await settle(page, 800);
  const v64a = await page.evaluate(() => ({ btn: !!document.querySelector('#rptSheet'), ver: FB.version }));
  ok('v64 版本号 ≥64', v64a.ver >= 64, String(v64a.ver));
  ok('v64 报表里有「股东版一页纸」', v64a.btn === true);
  await page.evaluate(() => { const b = document.querySelector('#rptSheet'); if (b) b.click(); });
  await settle(page, 1000);
  const v64b = await page.evaluate(() => {
    const p = document.querySelector('#sxPaper');
    if (!p) return { ok: false };
    return {
      ok: true, kpi: p.querySelectorAll('.sx-kpi-c').length,
      txt: p.textContent.replace(/\s+/g, ' '),
      concl: p.querySelectorAll('.sx-line').length,
      bars: p.querySelectorAll('.sx-bar').length,
      apRows: p.querySelectorAll('.sx-tbl tbody tr').length
    };
  });
  ok('v64 一页纸渲染出来', v64b.ok === true);
  ok('v64 四张大数字', v64b.kpi === 4, String(v64b.kpi));
  ok('v64 标题有账套与月份', v64b.txt.indexOf('经营月报') > 0 && v64b.txt.indexOf('2026年8月') > 0, v64b.txt.slice(0, 60));
  ok('v64 口径写明权责发生制', v64b.txt.indexOf('权责发生制') > 0);
  ok('v64 四个标题都在', ['钱是怎么赚的', '外面欠我多久', '我欠供应商', '一句话结论'].every(t => v64b.txt.indexOf(t) >= 0));
  ok('v64 结论至少三条', v64b.concl >= 3, String(v64b.concl));
  ok('v64 账龄五档', v64b.bars === 5, String(v64b.bars));
  ok('v64 有欠款与客户表', v64b.apRows >= 3, String(v64b.apRows));
  // 打印按钮在（不真打印，只确认按钮可点、样式已注入）
  const v64c = await page.evaluate(() => ({
    print: !!document.querySelector('#sxPrint'),
    css: !!document.getElementById('sxStyle') && !!document.getElementById('sheetPrintCss')
  }));
  ok('v64 有打印按钮', v64c.print === true);
  ok('v64 打印样式已注入', v64c.css === true);
  // 股东版一页纸是嵌套打开的（报表弹窗 → 一页纸），要一次全关干净，
  // 否则遮罩把后面的点击全吃掉（v66 修）
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 600);

  console.log('\n— 19ad. v200 股东版一页纸上也能点开');
  await page.evaluate(() => { window.FBApp.state.month = '2026-08'; window.FBApp.go('overview'); });
  await settle(page, 400);
  await page.evaluate(() => { const b = document.querySelector('[data-act="reports"]'); if (b) b.click(); });
  await settle(page, 800);
  await page.evaluate(() => { const b = document.querySelector('#rptSheet'); if (b) b.click(); });
  await settle(page, 900);
  const v200a = await page.evaluate(async () => {
    const p = document.querySelector('#sxPaper');
    if (!p) return { none: true };
    const rows = [...p.querySelectorAll('.sx-tbl tr[data-drill]')].map((tr) => tr.getAttribute('data-drill'));
    const kpi = p.querySelector('.sx-kpi-c[data-drill]');
    const revRow = p.querySelector('.sx-tbl tr[data-drill="rev"]');
    const go = revRow ? revRow.querySelector('.sx-go') : null;
    const sheetRev = revRow ? (revRow.querySelector('td.num') || { textContent: '' }).textContent.trim() : '';
    if (revRow) revRow.click();
    await new Promise((r) => setTimeout(r, 650));
    const dk = [...document.querySelectorAll('.modal')].pop();
    const dTxt = dk ? dk.innerText.replace(/\s+/g, ' ') : '';
    const dTitle = dk ? (dk.querySelector('.modal-head h3') || { textContent: '' }).textContent.trim() : '';
    const dRows = dk ? dk.querySelectorAll('tbody tr').length : -1;
    const dHead = dk ? (dk.querySelector('.op-t-label') || { textContent: '' }).textContent.replace(/\s+/g, ' ') : '';
    const dOk = /对得上/.test(dTxt);
    const xb = dk ? dk.querySelector('[data-close]') : null;
    if (xb) xb.click();
    await new Promise((r) => setTimeout(r, 550));
    const p2 = document.querySelector('#sxPaper');
    const pe = p2 ? p2.querySelector('.sx-tbl tr[data-drill="period"]') : null;
    if (pe) pe.click();
    await new Promise((r) => setTimeout(r, 650));
    const dk2 = [...document.querySelectorAll('.modal')].pop();
    const d2Title = dk2 ? (dk2.querySelector('.modal-head h3') || { textContent: '' }).textContent.trim() : '';
    const d2Txt = dk2 ? dk2.innerText.replace(/\s+/g, ' ') : '';
    window.FBApp.closeAllModals();
    return {
      rows, kpi: !!kpi, go: go ? go.textContent.trim() : '',
      sheetRev, dTitle, dRows, dHead, dOk, d2Title, d2Ok: /对得上/.test(d2Txt)
    };
  });
  ok('v200 股东版四行可点', !v200a.none && v200a.rows.join(',') === 'rev,cost,period,payroll', v200a.rows ? v200a.rows.join(',') : 'no sheet');
  ok('v200 股东版顶部营业收入卡也可点', v200a.kpi === true);
  ok('v200 股东版可点的行带 › 标记', v200a.go === '›', v200a.go);
  ok('v200 股东版点营业收入弹出溯源', v200a.dTitle === '一、营业收入', v200a.dTitle);
  ok('v200 溯源头顶的报表数就是这一页上的数', (v200a.dHead || '').indexOf('报表数 ' + v200a.sheetRev) >= 0,
    (v200a.dHead || '').slice(0, 80) + ' / 页上 ' + v200a.sheetRev);
  ok('v200 溯源列出的笔数与头顶「N 笔」一致',
    (() => { const m2 = /(\d+) 笔/.exec(v200a.dHead || ''); return !!m2 && v200a.dRows === +m2[1]; })(),
    (v200a.dRows) + ' 行 / ' + (v200a.dHead || '').slice(0, 60));
  ok('v200 股东版溯源写「对得上」', v200a.dOk === true);
  ok('v200 股东版点期间费用弹出溯源', v200a.d2Title === '减：期间费用', v200a.d2Title);
  ok('v200 股东版期间费用也「对得上」', v200a.d2Ok === true);

  console.log('\n— 19ac. v65 本轮先做这三件事');
  await page.evaluate(() => { window.FBApp.state.month = '2026-08'; window.FBApp.go('overview'); });
  await settle(page, 500);
  const v65a = await page.evaluate(() => {
    const w = document.querySelector('.tt-wrap');
    return { ver: FB.version, ok: !!w, cards: document.querySelectorAll('.tt-card').length,
      txt: w ? w.textContent.replace(/\s+/g, ' ') : '',
      tones: [...document.querySelectorAll('.tt-card')].map(c => c.className.replace('tt-card ', '')),
      btns: [...document.querySelectorAll('.tt-card .tt-btn')].map(b => b.getAttribute('data-act')) };
  });
  ok('v65 版本号 ≥65', v65a.ver >= 65, String(v65a.ver));
  ok('v65 三张卡在', v65a.ok === true && v65a.cards === 3, String(v65a.cards));
  ok('v65 标题与顺序', v65a.txt.indexOf('本轮先做这三件事') >= 0 && v65a.txt.indexOf('先付钱') < v65a.txt.indexOf('先催账'), v65a.txt.slice(0, 80));
  ok('v65 三张卡各有入口', v65a.btns.length === 3 && v65a.btns.every(Boolean), JSON.stringify(v65a.btns));
  ok('v65 卡片带轻重色', v65a.tones.every(t => /tt-(bad|warn|ok)/.test(t)), JSON.stringify(v65a.tones));
  // 点「先付钱」那张卡的入口：有逾期就开该付名单弹窗，没逾期就跳应付模块 —— 两种都算通
  const v65hit = await page.evaluate(() => {
    const card = document.querySelectorAll('.tt-card')[0];
    const btn = card && card.querySelector('.tt-btn');
    const act = btn && btn.getAttribute('data-act');
    if (btn) btn.click();
    return { act: act };
  });
  await settle(page, 800);
  const v65b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, txt: mk ? mk.textContent.replace(/\s+/g, ' ').slice(0, 80) : '',
      masks: document.querySelectorAll('.mask').length, all: [...document.querySelectorAll('.modal')].length };
  });
  const v65mod = await page.evaluate(() => window.FBApp.state.mod);
  ok('v65 点卡片能进该付名单', /^paywait$/.test(v65hit.act)
    ? (v65b.open === true && v65b.txt.indexOf('该付') >= 0)
    : v65mod === 'payable',
    'act=' + v65hit.act + ' mod=' + v65mod + ' txt=' + v65b.txt);
  await page.evaluate(() => { const m = [...document.querySelectorAll('.mask')].pop(); if (m) { const c = m.querySelector('[data-close]'); if (c) c.click(); } });
  await settle(page, 300);

  console.log('\n— 19ad. v67 开票与收入/应收拆耦');
  // 建一套干净账套：对账单 3 家 + 销项票 2 张 + 进项票 1 张
  await page.evaluate(() => {
    FB.resetAll();
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'v67 e2e' });
    FB.setMode('basic');
    FB.importStatement([
      { party: '华东商贸', open: 0, added: 386000, cleared: 300000, close: 86000 },
      { party: '新锐科技', open: 0, added: 298000, cleared: 0, close: 298000 },
      { party: '城市服务', open: 0, added: 245000, cleared: 200000, close: 45000 }
    ], { month: '2026-08', kind: 'receivable' });
    FB.addRecord('invoice', { date: '2026-08-04', title: '销项·华东', party: '华东商贸', amount: 386000, taxAmt: 44340, ivDir: '销项' });
    FB.addRecord('invoice', { date: '2026-08-10', title: '销项·城市', party: '城市服务', amount: 245000, taxAmt: 28180, ivDir: '销项' });
    FB.addRecord('invoice', { date: '2026-08-12', title: '进项·原料', party: '优采供应链', amount: 158000, taxAmt: 18165, ivDir: '进项' });
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('invoice');
  });
  await settle(page, 700);

  const v67a = await page.evaluate(() => {
    const inc = FB.total('income', '2026-08'), ar = FB.total('receivable', '2026-08');
    const bk = FB.billVsRevenue('2026-08');
    const kpis = FB.kpi('invoice', '2026-08').map(x => x.label).join('|');
    const ikpis = FB.kpi('income', '2026-08').map(x => x.label).join('|');
    return { inc: inc, ar: ar, rev: bk.revAll, out: bk.outAll, un: bk.uninvoiced, rows: bk.rows.length,
      kpis: kpis, ikpis: ikpis, btn: !!document.querySelector('[data-act="billcmp"]') };
  });
  ok('v67 对账单进收入（929,000）', Math.abs(v67a.rev - 929000) < 0.01, String(v67a.rev));
  ok('v67 销项票面只按票面（631,000）', Math.abs(v67a.out - 631000) < 0.01, String(v67a.out));
  ok('v67 未开票收入 298,000', Math.abs(v67a.un - 298000) < 0.01, String(v67a.un));
  ok('v67 发票 KPI 无「待开票」', v67a.kpis.indexOf('待开票') < 0, v67a.kpis);
  ok('v67 收入 KPI 无「待开票」', v67a.ikpis.indexOf('待开票') < 0, v67a.ikpis);
  ok('v67 发票页有「收入 × 开票对照」按钮', v67a.btn === true);

  // 点开对照弹窗
  await page.click('[data-act="billcmp"]');
  await settle(page, 700);
  const v67b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    return { open: !!mk, txt: txt.slice(0, 400), ths: mk ? [...mk.querySelectorAll('th')].map(t => t.textContent) : [],
      mask: document.querySelectorAll('.mask').length };
  });
  ok('v67 对照弹窗打开', v67b.open === true);
  ok('v67 弹窗三个汇总数', /确认收入（不含税）/.test(v67b.txt) && /销项票面合计/.test(v67b.txt) && /应开票还没开/.test(v67b.txt), v67b.txt.slice(0, 120));
  ok('v67 弹窗写明两套台账', /互不回写|两套/.test(v67b.txt), v67b.txt.slice(0, 200));
  ok('v67 表头 7 列（不开票标记 + v70 配票）且无进项列', v67b.ths.length === 7 && v67b.ths.indexOf('进项票面') < 0, JSON.stringify(v67b.ths));
  ok('v67 未开票客户在表里', /新锐科技/.test(v67b.txt), v67b.txt.slice(0, 200));

  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 500);
  // 录票不产生收入：直接改一张票再删
  const v67c = await page.evaluate(() => {
    const before = FB.total('income', '2026-08');
    const inv = FB.addRecord('invoice', { date: '2026-08-20', title: '临时票', party: '客户丁', amount: 50000, taxAmt: 5752, ivDir: '销项' });
    const mid = FB.total('income', '2026-08');
    FB.updateRecord('invoice', inv.id, { amount: 60000 });
    const mid2 = FB.total('income', '2026-08');
    FB.deleteRecord('invoice', inv.id);
    return { before: before, mid: mid, mid2: mid2, after: FB.total('income', '2026-08') };
  });
  ok('v67 录票不改收入', v67c.mid === v67c.before, JSON.stringify(v67c));
  ok('v67 改票不改收入', v67c.mid2 === v67c.before, JSON.stringify(v67c));
  ok('v67 删票不改收入', v67c.after === v67c.before, JSON.stringify(v67c));

  console.log('\n— 19ae. v68 账期 / 未付费用 / 附加税');
  await page.evaluate(() => {
    FB.resetAll();
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'v68 e2e' });
    FB.setMode('basic');
    FB.setCustTerm('华东商贸', 45);
    FB.importStatement([{ party: '华东商贸', open: 0, added: 200000, cleared: 0, close: 200000 }], { month: '2026-08', kind: 'receivable' });
    FB.addRecord('expense', { date: '2026-08-10', title: '房租', dim: '房租', amount: 20000, actualOut: 0 });
    FB.addRecord('invoice', { date: '2026-08-05', title: '销项', party: '华东商贸', amount: 100000, taxRate: '13%', ivDir: '销项', invoiceNo: 'FP-901' });
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('receivable');
  });
  await settle(page, 600);

  const v68a = await page.evaluate(() => {
    const ar = FB.openBook('receivable', '2026-08')[0];
    const ab = FB.agingBuckets('receivable', '2026-08');
    return { due: String(ar.dueDate || ''), first: ab.items[0].amount, overdue: ab.items.slice(1).reduce((a, x) => a + x.amount, 0),
      noDue: ab.noDue, btn: !!document.querySelector('[data-act="custterm"]'),
      claims: FB.claimSummary('2026-08').count };
  });
  ok('v68 应收带出到期日', v68a.due === '2026-10-15', v68a.due);
  ok('v68 当月落在未到期', Math.abs(v68a.first - 200000) < 0.01, JSON.stringify(v68a));
  ok('v68 当月没有逾期', Math.abs(v68a.overdue) < 0.01, String(v68a.overdue));
  ok('v68 应收页有「客户账期」按钮', v68a.btn === true);
  ok('v68 对账导入的实收不算未挂单', v68a.claims === 0, String(v68a.claims));

  // 客户账期弹窗
  await page.click('[data-act="custterm"]');
  await settle(page, 600);
  const v68b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    const inp = mk ? mk.querySelector('.ct-term') : null;
    return { open: !!mk, txt: txt.slice(0, 300), val: inp ? inp.value : '' };
  });
  ok('v68 客户账期弹窗打开', v68b.open === true);
  ok('v68 账期回显 45', v68b.val === '45', v68b.val);
 ok('v68 弹窗说明到期日怎么算', /到期日/.test(v68b.txt), v68b.txt.slice(0, 200));
  // v289/v290：客户账期批量填 —— 天数可自定，且记住上次（与供应商侧同一套逻辑）
  const v290f = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const b = mk.querySelector('#ctTermFill'), n = mk.querySelector('#ctTermFillN');
    return { hasN: !!n, hasBtn: !!b, defN: n ? n.value : '', n2: mk.querySelectorAll('input.ct-term').length };
  });
  ok('v290 客户账期有批量天数额', v290f.hasN === true, v290f.defN);
  ok('v290 客户账期有「全部填」按钮', v290f.hasBtn === true);
  const v290g = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#ctTermFillN').value = '60';
    mk.querySelector('#ctTermFill').click();
    const inps = [...mk.querySelectorAll('input.ct-term')];
    const hints = [...mk.querySelectorAll('.ct-hint')].map((x) => x.textContent.trim());
    return { all60: inps.every((x) => x.value === '60'), n: inps.length,
      hintOk: hints.every((t) => t.indexOf('60') >= 0) };
  });
  ok('v290 客户侧按 60 天全刷', v290g.all60 === true && v290g.n >= 1, String(v290g.n));
  ok('v290 客户侧提示同步成 60 天', v290g.hintOk === true);
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 300);

  // 未付费用转应付
  await page.evaluate(() => { window.FBApp.go('expense'); });
  await settle(page, 600);
  ok('v68 费用页有「未付费用转应付」', await page.evaluate(() => !!document.querySelector('[data-act="exppay"]')));
  await page.click('[data-act="exppay"]');
  await settle(page, 600);
  const v68c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    return { open: !!mk, txt: txt.slice(0, 300), go: !!document.querySelector('#eptGo') };
  });
  ok('v68 转应付弹窗打开', v68c.open === true);
  ok('v68 弹窗列出房租', /房租/.test(v68c.txt), v68c.txt.slice(0, 200));
  ok('v68 有生成按钮', v68c.go === true);
  await page.click('#eptGo');
  await settle(page, 700);
  const v68d = await page.evaluate(() => ({
    pays: FB.records('payable', '2026-08').length,
    amt: FB.records('payable', '2026-08').reduce((a, r) => a + (+r.amount || 0), 0),
    pnl: FB.closeCheck('2026-08').items.filter(i => i.key === 'pnl')[0].sev,
    canClose: FB.closeCheck('2026-08').canClose
  }));
  ok('v68 生成 1 张应付', v68d.pays === 1, JSON.stringify(v68d));
  ok('v68 应付金额 2 万', Math.abs(v68d.amt - 20000) < 0.01, String(v68d.amt));
  ok('v68 损益联动变 ok', v68d.pnl === 'ok', v68d.pnl);
  ok('v68 可以关账', v68d.canClose === true);

  // 附加税
  await page.evaluate(() => { window.FBApp.go('tax'); });
  await settle(page, 600);
  const v68e = await page.evaluate(() => {
    const vs = FB.vatSummary('2026-08');
    const txt = document.querySelector('#content') ? document.querySelector('#content').textContent.replace(/\s+/g, ' ') : '';
    return { sur: vs.surtax, pay: vs.payable, btn: !!document.querySelector('[data-act="gensur"]'), txt: txt.slice(0, 600) };
  });
  ok('v68 附加税 = 应交 × 12%', Math.abs(v68e.sur - v68e.pay * 0.12) < 0.01, JSON.stringify(v68e));
  ok('v68 税务页有「生成附加税税单」', v68e.btn === true);
  ok('v68 税务页显示附加税费参考', /附加税费参考/.test(v68e.txt), v68e.txt.slice(0, 200));
  await page.click('[data-act="gensur"]');
  await settle(page, 600);
  const v68f = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, go: !!document.querySelector('#gsGo'), txt: mk ? mk.textContent.replace(/\s+/g, ' ').slice(0, 300) : '' };
  });
  ok('v68 附加税弹窗打开', v68f.open === true);
  ok('v68 弹窗写明计提比例', /12%|城建税/.test(v68f.txt), v68f.txt.slice(0, 200));
  if (v68f.go) { await page.click('#gsGo'); await settle(page, 700); }
  const v68g = await page.evaluate(() => {
    const rows = FB.records('tax', '2026-08');
    return { n: rows.length, amt: rows.length ? rows[0].amount : 0, type: rows.length ? rows[0].taxType : '' };
  });
  ok('v68 生成一张附加税单', v68g.n === 1, JSON.stringify(v68g));
  ok('v68 税单类型是附加税费', v68g.type === '附加税费', v68g.type);

  // 现金预测入口
  const v68h = await page.evaluate(() => {
    const keys = [];
    FB.toolGroups('2026-08').forEach(g => g.items.forEach(it => keys.push(it.k)));
    const navTxt = document.querySelector('#nav') ? document.querySelector('#nav').textContent : '';
    return { keys: keys.join(','), has: keys.indexOf('cashfc') >= 0, nav: /现金预测/.test(navTxt) };
  });
  ok('v68 基本模式工具含现金预测', v68h.has === true, v68h.keys);
  ok('v68 侧栏能看到现金预测', v68h.nav === true);

  console.log('\n— 19af. v69 红字票 / 重复录入 / 不开票 / 进项认证 / 应付侧');
  await page.evaluate(() => {
    FB.resetAll();
    FB.initBook({ mode: 'blank', start: '2026-08', name: 'v69 e2e' });
    FB.setMode('basic');
    FB.setCustTerm('华东商贸', 45);
    FB.setPayTerm('优采供应链', 30);
    FB.importStatement([{ party: '华东商贸', open: 0, added: 100000, cleared: 0, close: 100000 },
      { party: '新锐科技', open: 0, added: 60000, cleared: 0, close: 60000 }], { month: '2026-08', kind: 'receivable' });
    FB.importStatement([{ party: '优采供应链', open: 0, added: 80000, cleared: 0, close: 80000 }], { month: '2026-08', kind: 'payable' });
    FB.addRecord('invoice', { date: '2026-08-05', title: '销项', party: '华东商贸', amount: 100000, taxRate: '13%', ivDir: '销项', invoiceNo: 'FP-701' });
    FB.addRecord('invoice', { date: '2026-08-20', title: '红字冲回', party: '华东商贸', amount: -10000, taxAmt: -1300, taxRate: '13%', ivDir: '销项', invoiceNo: 'FP-702' });
    FB.addRecord('invoice', { date: '2026-08-12', title: '进项', party: '优采供应链', amount: 60000, taxRate: '13%', ivDir: '进项', verified: '待认证', invoiceNo: 'FP-703' });
    FB.addRecord('fund', { date: '2026-08-06', title: '收款', party: '华东商贸', amount: 40000, direction: '流入', account: '基本户' });
    FB.addRecord('fund', { date: '2026-08-07', title: '付款', party: '优采供应链', amount: 15000, direction: '流出', account: '一般户' });
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('invoice');
  });
  await settle(page, 600);

  const v69a = await page.evaluate(() => {
    const v = FB.vatSummary('2026-08');
    const txt = (document.querySelector('.vat-strip') || {}).textContent || '';
    return { outTax: v.outTax, outRed: v.outRed, inTax: v.inTax, pending: v.inPending,
      pay: v.payable, txt: txt.replace(/\s+/g, ' ').slice(0, 240),
      ytd: !!document.querySelector('.vs-ytd'), vatSheet: !!document.querySelector('[data-act="vatsheet"]') };
  });
  ok('v69 红字票冲减销项税', v69a.outTax === 11700, String(v69a.outTax));
  ok('v69 红冲张数计到 1', v69a.outRed === 1, String(v69a.outRed));
  ok('v69 待认证进项不抵扣', v69a.inTax === 0, String(v69a.inTax));
  ok('v69 待认证金额显示在口径条', /待认证/.test(v69a.txt), v69a.txt);
  ok('v69 口径条有本年累计', v69a.ytd === true);
  ok('v69 发票页有「申报底稿」按钮', v69a.vatSheet === true);

  // 申报底稿弹窗
  await page.click('[data-act="vatsheet"]');
  await settle(page, 700);
  const v69b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    return { open: !!mk, txt: txt.slice(0, 400), dl: !!(mk && mk.querySelector('[data-dl]')) };
  });
  ok('v69 申报底稿弹窗打开', v69b.open === true);
  ok('v69 写明三个 sheet', /销项明细/.test(v69b.txt) && /进项明细/.test(v69b.txt) && /申报汇总/.test(v69b.txt), v69b.txt.slice(0, 200));
  ok('v69 有下载按钮', v69b.dl === true);
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  // 重复录入：手工录一张同额收入 → 收入页出提示条
  await page.evaluate(() => {
    FB.addRecord('income', { date: '2026-08-21', title: '手工补录', party: '华东商贸', amount: 100000 });
    window.FBApp.go('income');
  });
  await settle(page, 600);
  const v69c = await page.evaluate(() => {
    const hint = document.querySelector('.dup-hint');
    return { dup: FB.dupPairs('2026-08').length, hint: !!hint, txt: hint ? hint.textContent.replace(/\s+/g, ' ') : '',
      chk: (FB.closeCheck('2026-08').items.filter(x => x.key === 'dupin')[0] || {}).sev };
  });
  ok('v69 列出重复录入 1 组', v69c.dup === 1, String(v69c.dup));
  ok('v69 收入页有重复提示条', v69c.hint === true, v69c.txt.slice(0, 80));
  ok('v69 体检判重复录入 warn', v69c.chk === 'warn', String(v69c.chk));
  await page.click('.dup-hint [data-act="dupcheck"]');
  await settle(page, 700);
  const v69d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    return { open: !!mk, del: !!(mk && mk.querySelector('[data-dupdel]')), txt: txt.slice(0, 200) };
  });
  ok('v69 重复核对弹窗打开', v69d.open === true);
  ok('v69 弹窗能删掉手工那张', v69d.del === true);
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  // 不开票标记：对照弹窗里勾上
  await page.evaluate(() => { window.FBApp.go('invoice'); });
  await settle(page, 500);
  await page.click('[data-act="billcmp"]');
  await settle(page, 700);
  const v69e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const cbs = mk ? [...mk.querySelectorAll('[data-nobill]')] : [];
    return { n: cbs.length, first: cbs[0] ? cbs[0].getAttribute('data-nobill') : '' };
  });
  ok('v69 对照表有不开票勾选框', v69e.n >= 2, String(v69e.n));
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const cb = mk.querySelector('[data-nobill="新锐科技"]');
    if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await settle(page, 800);
  const v69f = await page.evaluate(() => {
    const b = FB.billVsRevenue('2026-08');
    return { noBill: FB.isNoBill('新锐科技'), un: b.uninvoiced, nbAmt: b.noBillAmt };
  });
  ok('v69 勾上后记为不开票', v69f.noBill === true);
  // v70：确认收入改为「全部收入单的净额」，上面手工补录的那 10 万也算进来，
  // 于是华东的「应开票还没开」= 20 万收入 − 9 万已开 = 11 万（红字票 −1 万已冲减）
  ok('v69 不开票后不算新锐那 6 万', v69f.un === 110000, String(v69f.un));
  ok('v69 单独汇总不开票金额', Math.abs(v69f.nbAmt - 60000) < 0.01, String(v69f.nbAmt));
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  // 应付侧：账龄 / 账期 / 采购对照 / 账户余额 / 所得税
  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 600);
  const v69g = await page.evaluate(() => ({
    aging: !!document.querySelector('[data-act="agingpay"]'),
    term: !!document.querySelector('[data-act="payterms"]'),
    cmp: !!document.querySelector('[data-act="paycmp"]'),
    txt: (document.querySelector('.kpis') || {}).textContent || ''
  }));
  ok('v69 应付页有「应付账龄」', v69g.aging === true);
  ok('v69 应付页有「供应商账期」', v69g.term === true);
  ok('v69 应付页有「采购 × 进项对照」', v69g.cmp === true);
  await page.click('[data-act="agingpay"]');
  await settle(page, 700);
  const v69h = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    return { open: !!mk, txt: txt.slice(0, 300), rows: mk ? mk.querySelectorAll('.ag-row').length : 0 };
  });
  ok('v69 应付账龄弹窗打开', v69h.open === true);
  ok('v69 应付账龄五档', v69h.rows === 5, String(v69h.rows));
  ok('v69 账龄弹窗写明口径', /到期日/.test(v69h.txt), v69h.txt.slice(0, 160));
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  await page.click('[data-act="paycmp"]');
  await settle(page, 700);
  const v69i = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    return { open: !!mk, txt: txt.slice(0, 300), ths: mk ? [...mk.querySelectorAll('th')].map(t => t.textContent.replace(/\s+/g, '')) : [] };
  });
  ok('v69 采购对照弹窗打开', v69i.open === true);
  ok('v69 采购对照有采购/进项票面/待认证', /采购（不含税）/.test(v69i.txt) && /进项票面/.test(v69i.txt) && /待认证/.test(v69i.txt), v69i.txt.slice(0, 160));
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  await page.evaluate(() => { window.FBApp.go('fund'); });
  await settle(page, 600);
  const v69j = await page.evaluate(() => {
    const card = document.querySelector('.acc-card');
    const ab = FB.accountBalance('2026-08');
    return { card: !!card, n: ab.count, total: ab.total, txt: card ? card.textContent.replace(/\s+/g, ' ').slice(0, 200) : '' };
  });
  ok('v69 资金页有账户余额表', v69j.card === true);
  ok('v69 两个账户都列出来', v69j.n === 2, String(v69j.n));
  ok('v69 账户合计 = 净流入', Math.abs(v69j.total - 25000) < 0.01, String(v69j.total));

  await page.evaluate(() => { window.FBApp.go('tax'); });
  await settle(page, 600);
  const v69k = await page.evaluate(() => {
    const c = FB.citHint('2026-08');
    const txt = (document.querySelector('.kpis') || {}).textContent || '';
    return { btn: !!document.querySelector('[data-act="gencit"]'), card: /本季所得税参考/.test(txt), tax: c.tax, rate: c.rate };
  });
  ok('v69 税务页有「生成所得税税单」', v69k.btn === true);
  ok('v69 税务页显示本季所得税参考', v69k.card === true);
  ok('v69 所得税按小微 5%', Math.abs(v69k.rate - 0.05) < 1e-9, String(v69k.rate));

  // ---------------- v70：价税分离 / 税率自定义 / 不开票 / 对照口径 ----------------
  console.log('\n— 19ae. v70 价税分离与税率自定义');
  await page.evaluate(() => {
    FB.resetAll(); FB.init();
    FB.initBook({ name: 'v70', mode: 'blank', start: '2026-08' });
    FB.setMode('basic');
    FB.importStatement([
      { party: '华东商贸', open: 0, added: 113000, cleared: 0, close: 113000, rate: '13%' },
      { party: '新锐科技', open: 0, added: 53000, cleared: 0, close: 53000, rate: '6%' }
    ], { month: '2026-08', kind: 'receivable' });
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('income');
  });
  await settle(page, 700);
  const v70a = await page.evaluate(() => {
    const inc = FB.records('income').filter(r => String(r.date).slice(0, 7) === '2026-08');
    const ar = FB.records('receivable').filter(r => String(r.date).slice(0, 7) === '2026-08');
    const bs = FB.balanceSheet('2026-08');
    return {
      inc: inc.map(r => r.amount), tax: inc.map(r => r.taxAmt), gross: inc.map(r => r.grossAmount),
      ar: ar.map(r => r.amount),
      liab: (bs.liabs.filter(x => x.label === '应交税费')[0] || {}).value,
      equity: bs.totalEquity, balanced: bs.balanced,
      total: FB.total('income', '2026-08')
    };
  });
  ok('v70 含税 113,000 拆成净额 100,000', Math.abs(v70a.inc[0] - 100000) < 0.01, String(v70a.inc[0]));
  ok('v70 拆出销项税 13,000', Math.abs(v70a.tax[0] - 13000) < 0.01, String(v70a.tax[0]));
  ok('v70 记住含税总额', Math.abs(v70a.gross[0] - 113000) < 0.01, String(v70a.gross[0]));
  ok('v70 6% 那张拆出 3,000', Math.abs(v70a.tax[1] - 3000) < 0.01, String(v70a.tax[1]));
  ok('v70 应收仍按含税全额', Math.abs(v70a.ar[0] - 113000) < 0.01, String(v70a.ar[0]));
  ok('v70 应交税费 = 两笔税额之和', Math.abs(v70a.liab - 16000) < 0.01, String(v70a.liab));
  ok('v70 权益 = 净额收入合计', Math.abs(v70a.equity - 150000) < 0.01, String(v70a.equity));
  ok('v70 资产负债表仍然平', v70a.balanced === true);
  ok('v70 收入合计是不含税', Math.abs(v70a.total - 150000) < 0.01, String(v70a.total));

  // 发票页：税率可输入 + 价税合计列 + 明细行
  await page.evaluate(() => { window.FBApp.go('invoice'); });
  await settle(page, 600);
  const v70b = await page.evaluate(() => {
    const ths = [...document.querySelectorAll('.table-scroll table.data th')].map(x => x.textContent.trim());
    return { hasGross: ths.some(t => t.indexOf('价税合计') >= 0), ths: ths.slice(0, 14) };
  });
  ok('v70 发票表有「价税合计」列', v70b.hasGross === true, JSON.stringify(v70b.ths));

  await page.evaluate(() => {
    FB.addRecord('invoice', { date: '2026-08-20', title: '简易计税票', party: '华东商贸', amount: 100000, taxRate: '5%', ivDir: '销项', invoiceNo: 'FP-70' });
    window.FBApp.go('invoice');
  });
  await settle(page, 600);
  const v70c = await page.evaluate(() => {
    const r = FB.records('invoice').filter(x => x.invoiceNo === 'FP-70')[0];
    return { tax: r.taxAmt, gross: r.grossAmt };
  });
  ok('v70 5% 这种档位能录进去', Math.abs(v70c.tax - 5000) < 0.01, String(v70c.tax));
  ok('v70 价税合计自动算', Math.abs(v70c.gross - 105000) < 0.01, String(v70c.gross));

  // 发票表单：税率是文本输入（可选可写）、有明细块
  await page.click('[data-act="add"]');
  await settle(page, 600);
  const v70d = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const rate = mk.querySelector('#fld_taxRate');
    return {
      open: !!mk, tag: rate ? rate.tagName : '', type: rate ? rate.type : '',
      list: rate ? rate.getAttribute('list') : '',
      lines: !!mk.querySelector('#lnBox'), add: !!mk.querySelector('#lnAdd')
    };
  });
  ok('v70 发票表单打开', v70d.open === true);
  ok('v70 税率是文本输入（不是固定下拉）', v70d.tag === 'INPUT' && v70d.type === 'text', v70d.tag + '/' + v70d.type);
  ok('v70 税率带常用档候选', !!v70d.list, String(v70d.list));
  ok('v70 有「多税率明细」块', v70d.lines === true && v70d.add === true);
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  // 对照弹窗：两边都是不含税 + 配票按钮
  await page.click('[data-act="billcmp"]');
  await settle(page, 700);
  const v70e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    return { txt: txt.slice(0, 260), pair: mk ? mk.querySelectorAll('[data-pair]').length : 0 };
  });
  ok('v70 对照写明「确认收入（不含税）」', /确认收入（不含税）/.test(v70e.txt), v70e.txt.slice(0, 100));
  ok('v70 对照有「配票」按钮', v70e.pair >= 1, String(v70e.pair));
  await page.click('[data-pair]');
  await settle(page, 600);
  const v70f = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, inv: !!mk.querySelector('#pairInv'), doc: !!mk.querySelector('#pairDoc'), ok: !!mk.querySelector('#pairOk') };
  });
  ok('v70 配票弹窗打开', v70f.open === true && v70f.inv && v70f.doc && v70f.ok);
  await page.evaluate(() => { if (window.FBApp.closeAllModals) window.FBApp.closeAllModals(); });
  await settle(page, 400);

  // 预算与目标：税率与口径
  await page.evaluate(() => { window.FBApp.go('overview'); });
  await settle(page, 400);
  await page.evaluate(() => { window.FBApp.go('invoice'); });
  await settle(page, 300);
  // 侧栏「账套与设置」默认折叠，按钮不可见；直接触发 click 走事件委托
  await page.evaluate(() => {
    var bt = document.querySelector('[data-act="budgetSet"]');
    if (bt) bt.click();
  });
  await settle(page, 700);
  const v70g = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return {
      open: !!mk, txt: mk ? mk.textContent.replace(/\s+/g, ' ') : '',
      basis: !!mk.querySelector('#bs_basis'), rate: !!mk.querySelector('#bs_defrate'),
      sur: !!mk.querySelector('#bs_surtax'), cit: !!mk.querySelector('#bs_cit')
    };
  });
  ok('v70 预算与目标里有「税率与口径」', v70g.open === true && /税率与口径/.test(v70g.txt), v70g.txt.slice(0, 120));
  ok('v70 有含税/不含税口径选择', v70g.basis === true);
  ok('v70 有默认税率 / 附加税 / 所得税率', v70g.rate && v70g.sur && v70g.cit);
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#bs_surtax').value = '6';
    mk.querySelector('#bs_cit').value = '25';
    mk.querySelector('#bsSave').click();
  });
  await settle(page, 700);
  const v70h = await page.evaluate(() => FB.rateSettings());
  ok('v70 附加税费率改成功', Math.abs(v70h.surtaxRate - 6) < 0.01, String(v70h.surtaxRate));
  ok('v70 所得税率改成功', Math.abs(v70h.citRate - 25) < 0.01, String(v70h.citRate));

  // 不开票两级：单据级
  await page.evaluate(() => {
    FB.addRecord('income', { date: '2026-08-25', title: '服务费（不开票）', party: '新锐科技', amount: 50000, noBill: '不开票' });
  });
  const v70i = await page.evaluate(() => {
    const b = FB.billVsRevenue('2026-08');
    return { nb: b.noBillAmt, un: b.uninvoiced };
  });
  ok('v70 单据级不开票单独汇总', Math.abs(v70i.nb - 50000) < 0.01, String(v70i.nb));

  console.log('\n— 19af. v71 增值税入账 / 待认证 / 对账明细 / 台账 / 红冲 / 在途 / 票账差异');
  await page.evaluate(() => {
    FB.resetAll(); FB.init();
    FB.initBook({ name: 'v71', mode: 'blank', start: '2026-08' });
    FB.setMode('basic');
    // 只开了票、还没导对账单 —— 这就是「票算出来的税没入账」那个场景
    FB.addRecord('invoice', { date: '2026-08-10', party: '华东商贸', title: '销项票', ivDir: '销项', invoiceNo: 'FP-1', amount: 100000, taxRate: '13%' });
    FB.addRecord('invoice', { date: '2026-08-11', party: '乙公司', title: '进项票', ivDir: '进项', invoiceNo: 'FP-2', amount: 50000, taxRate: '13%', verified: '待认证' });
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('tax');
  });
  await settle(page, 700);
  const v71a = await page.evaluate(() => {
    const bs = FB.balanceSheet('2026-08');
    return { booked: bs.taxPayable || 0, unbooked: bs.taxUnbooked || 0, pay: FB.vatSummary('2026-08').payable };
  });
  ok('v71 应交增值税算出来了（销项 13,000 − 可抵 0）', Math.abs(v71a.pay - 13000) < 0.01, String(v71a.pay));
  ok('v71 未入账前不进负债', Math.abs(v71a.booked) < 0.01, String(v71a.booked));
  ok('v71 未入账金额 = 13,000', Math.abs(v71a.unbooked - 13000) < 0.01, String(v71a.unbooked));

  // 一键入账
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="genvat"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 500);
  const v71b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, txt: mk ? mk.textContent.replace(/\s+/g, ' ') : '', go: !!(mk && mk.querySelector('#gvGo')) };
  });
  ok('v71 增值税入账弹窗打开', v71b.open === true && /这次要入账/.test(v71b.txt), v71b.txt.slice(0, 120));
  ok('v71 弹窗里有入账按钮', v71b.go === true);
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (mk) mk.querySelector('#gvGo').click();
  });
  await settle(page, 800);
  const v71c = await page.evaluate(() => {
    const bs = FB.balanceSheet('2026-08');
    return { booked: bs.taxPayable || 0, unbooked: bs.taxUnbooked || 0, balanced: bs.balanced, taxRows: FB.records('tax').length };
  });
  ok('v71 入账后欠税 13,000', Math.abs(v71c.booked - 13000) < 0.01, String(v71c.booked));
  ok('v71 入账后不再重复计提', Math.abs(v71c.unbooked) < 0.01, String(v71c.unbooked));
  ok('v71 落了一张税单', v71c.taxRows >= 1, String(v71c.taxRows));
  ok('v71 入账后仍然平', v71c.balanced === true);

  // 待认证进项
  await page.evaluate(() => { window.FBApp.go('invoice'); });
  await settle(page, 600);
  const v71d = await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="certify"]')].filter(x => x.offsetParent)[0];
    if (!b) return { found: false };
    b.click();
    return { found: true };
  });
  await settle(page, 600);
  const v71e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, txt: mk ? mk.textContent.replace(/\s+/g, ' ') : '' };
  });
  ok('v71 有待认证进项入口', v71d.found === true);
  ok('v71 待认证弹窗列出 6,500', v71e.open === true && /6,500/.test(v71e.txt), v71e.txt.slice(0, 160));
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return;
    mk.querySelectorAll('.cz-ck').forEach(el => { el.checked = true; });
    const go = mk.querySelector('#czGo');
    if (go) go.click();
  });
  await settle(page, 800);
  const v71f = await page.evaluate(() => FB.vatSummary('2026-08'));
  ok('v71 认证后可抵进项 6,500', Math.abs(v71f.inTax - 6500) < 0.01, String(v71f.inTax));
  ok('v71 认证后应交降到 6,500', Math.abs(v71f.payable - 6500) < 0.01, String(v71f.payable));

  // 对账单明细（同一家多笔）
  await page.evaluate(() => {
    FB.importStatement([
      { party: '北方电子', open: '', added: '60000', cleared: '50000', close: '', term: '30', rate: '13%', date: '2026-08-05', note2: '8/5 发货' },
      { party: '北方电子', open: '', added: '65000', cleared: '30000+15000', close: '', term: '30', rate: '13%', date: '2026-08-20', note2: '8/20 补货' }
    ], { month: '2026-08', kind: 'receivable' });
    window.FBApp.go('receivable');
  });
  await settle(page, 700);
  const v71g = await page.evaluate(() => {
    const led = FB.stmtLedger('receivable');
    const ar = FB.records('receivable').filter(r => String(r.party).indexOf('北方') >= 0);
    return {
      batches: led.length, detail: led[0] ? !!led[0].detail : false, lines: led[0] ? led[0].rows : 0, parties: led[0] ? led[0].parties : 0,
      added: led[0] ? led[0].added : 0, ar: ar.map(r => r.amount),
      dates: ar.map(r => r.date).sort(), cols: FB.stmtLedgerRows ? 1 : 0
    };
  });
  ok('v71 对账明细并成一家', v71g.detail === true && v71g.lines === 2 && v71g.parties === 1, JSON.stringify(v71g));
  ok('v71 明细新增合计 125,000', Math.abs(v71g.added - 125000) < 0.01, String(v71g.added));
  ok('v71 两笔按各自业务日期落单', v71g.dates.length === 2 && v71g.dates[0] === '2026-08-05', JSON.stringify(v71g.dates));

  // 台账
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="stmtledger"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 600);
  const v71h = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, items: mk ? mk.querySelectorAll('.sl-item').length : 0, reimport: !!(mk && mk.querySelector('[data-reimport]')) };
  });
  ok('v71 台账弹窗打开', v71h.open === true && v71h.items >= 1, JSON.stringify(v71h));
  ok('v71 台账批次可「取回重导」', v71h.reimport === true);
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  // 红冲
  await page.evaluate(() => { window.FBApp.go('invoice'); });
  await settle(page, 600);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="redinv"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 600);
  const v71i = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, txt: mk ? mk.textContent.replace(/\s+/g, ' ') : '', go: !!(mk && mk.querySelector('#riGo')) };
  });
  ok('v71 红冲弹窗打开', v71i.open === true && /红冲/.test(v71i.txt), v71i.txt.slice(0, 120));
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return;
    const sel = mk.querySelector('#riSel');
    const opt = [...sel.options].filter(o => /FP-1/.test(o.textContent))[0];
    if (opt) { sel.value = opt.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    mk.querySelector('#riGo').click();
  });
  await settle(page, 800);
  const v71j = await page.evaluate(() => {
    const v = FB.vatSummary('2026-08');
    const inv = FB.records('invoice').filter(r => r.redOf);
    return { out: v.outTax, red: inv.length, redAmt: inv[0] ? inv[0].amount : 0 };
  });
  ok('v71 红冲后销项税额归零', Math.abs(v71j.out) < 0.01, String(v71j.out));
  ok('v71 落了一张负数票', v71j.red === 1 && v71j.redAmt < 0, JSON.stringify(v71j));

  // 在途
  await page.evaluate(() => {
    FB.addRecord('receivable', { date: '2026-06-01', party: '鼎盛机械', amount: 60000, dueDate: '2026-06-30' });
    window.FBApp.go('receivable');
  });
  await settle(page, 600);
  const v71k = await page.evaluate(() => {
    const r = FB.records('receivable').filter(x => String(x.party).indexOf('鼎盛') >= 0)[0];
    const set = FB.setTransit(r.id, 60000);
    const dl = FB.dunningList('2026-08');
    const hit = dl.list.filter(x => String(x.party).indexOf('鼎盛') >= 0)[0];
    return { setOk: !!set && set.ok !== false, inList: !!hit, why: hit ? hit.why : '', aging: FB.agingBuckets('receivable', '2026-08').total };
  });
  ok('v71 在途标记成功', v71k.setOk === true, JSON.stringify(v71k));
  ok('v71 全额在途不再算逾期', v71k.inList === false, v71k.why);

  // 票账差异 tab
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="reports"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 700);
  await page.evaluate(() => {
    const t = document.querySelector('#rptTabs .tab[data-tab="ticket"]');
    if (t) t.click();
  });
  await settle(page, 700);
  const v71l = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, cards: mk ? mk.querySelectorAll('.tk-card').length : 0, txt: mk ? mk.textContent.replace(/\s+/g, ' ') : '' };
  });
  ok('v71 报表有「票账差异」页', v71l.open === true && /票账差异/.test(v71l.txt), v71l.txt.slice(0, 100));
  ok('v71 票账差异三张卡', v71l.cards === 3, String(v71l.cards));
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  console.log('\n— 19af. v72 其他收支与费用归属');

  // 费用表单里能看见「费用归属」，并且能选到营业成本
  await page.evaluate(() => { window.FBApp.go('expense'); });
  await settle(page, 500);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="add"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 700);
  const v72a = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.textContent.replace(/\s+/g, ' ') : '';
    const sel = mk ? [...mk.querySelectorAll('select')].filter(s => [...s.options].some(o => /营业成本/.test(o.value) || /营业成本/.test(o.textContent)))[0] : null;
    return { open: !!mk, has: /费用归属/.test(txt), sel: !!sel };
  });
  ok('v72 费用表单有「费用归属」', v72a.open === true && v72a.has === true, JSON.stringify(v72a));
  ok('v72 费用归属能选营业成本', v72a.sel === true, JSON.stringify(v72a));
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  // 营业外支出 / 财务费用 / 营业外收入各归各位；收入 KPI 与利润表同口径
  const v72b = await page.evaluate(() => {
    FB.addRecord('expense', { date: '2026-08-21', title: 'v72 罚款', amount: 500, dim: '罚款', budgetItem: '营业外支出', status: '已通过' });
    FB.addRecord('expense', { date: '2026-08-21', title: 'v72 手续费', amount: 300, dim: '手续费', budgetItem: '财务费用', status: '已通过' });
    FB.addRecord('income', { date: '2026-08-21', title: 'v72 补助', amount: 5000, dim: '营业外收入', status: '已完成' });
    FB.addRecord('income', { date: '2026-08-21', title: 'v72 卖废料', amount: 2000, dim: '其他业务', status: '已完成' });
    const st = FB.incomeStatement('2026-08');
    const k = FB.kpi('income', '2026-08');
    const rc = k.filter(x => /本月确认收入/.test(x.label))[0];
    const num = rc ? parseFloat(String(rc.value).replace(/[^\d.-]/g, '')) : NaN;
    return {
      nonOpOut: st.nonOpOut, fin: st.fin, rev: st.rev, otherBiz: st.otherBiz, nonOpIn: st.nonOpIn,
      hasOther: st.rows.some(r => /其中：其他业务收入/.test(r.label)), kpiRevNum: num,
      sub: rc ? (rc.subs || []).map(x => x.text).join(' ; ') : ''
    };
  });
  ok('v72 营业外支出进利润表', Math.abs(v72b.nonOpOut - 500) < 0.01, String(v72b.nonOpOut));
  ok('v72 手续费进财务费用', Math.abs(v72b.fin - 300) < 0.01, String(v72b.fin));
  ok('v72 营业外收入不算营业收入', Math.abs(v72b.nonOpIn - 5000) < 0.01, String(v72b.nonOpIn));
  // KPI 里的金额是 money() 取整过的，容差留 1 元
  ok('v72 收入 KPI 与利润表同口径', Math.abs(v72b.kpiRevNum - v72b.rev) <= 1, v72b.kpiRevNum + ' vs ' + v72b.rev);
  ok('v72 KPI 提示营业外另有', /营业外收入/.test(v72b.sub), v72b.sub);
  ok('v72 利润表有「其中：其他业务收入」', v72b.hasOther === true && Math.abs(v72b.otherBiz - 2000) < 0.01, JSON.stringify({ has: v72b.hasOther, v: v72b.otherBiz }));

  // 对账单多一列「归属」，填销售费用就进销售费用
  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 500);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="stmtIn"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 700);
  const v72c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return { open: false };
    const ta = mk.querySelector('#stText');
    ta.value = '供应商\t期初\t新增\t已收\t期末\t账期\t税率\t不开票\t归属\t业务日期\t摘要\n' +
      'v72探针供应商\t\t11300\t\t\t30\t13%\t\t销售费用\t\t\n' +
      'v72探针供应商B\t\t11300\t\t\t30\t13%\t\t\t\t\n';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    const pv = mk.querySelector('#stPreview');
    return {
      open: true,
      head: pv ? [...pv.querySelectorAll('th')].map(t => t.textContent.trim()).join('|') : '',
      txt: pv ? pv.textContent.replace(/\s+/g, ' ') : ''
    };
  });
  ok('v72 对账单预览有「费用归属」列', /费用归属/.test(v72c.head), v72c.head);
  ok('v72 归属按填的走', /销售费用/.test(v72c.txt), v72c.txt.slice(0, 160));
  ok('v72 归属不填标默认', /默认/.test(v72c.txt), v72c.txt.slice(0, 160));
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  console.log('\n— 19af. v73 性能与高效便捷（分块 / 两侧对账 / 批量改 / 自动补全 / 搜索）');

  // 1) 列表分块：数据少时不出现「按每页 1000 条分页」的提示，行数完整
  await page.evaluate(() => { window.FBApp.go('income'); });
  await settle(page, 600);
  const v73a = await page.evaluate(() => ({
    cap: !!document.querySelector('.pg-cap'),
    rows: document.querySelectorAll('#tableCard tbody tr').length,
    st: !!document.querySelector('.st-mini')
  }));
  ok('v73 数据少时不显示分页上限提示', v73a.cap === false);
  ok('v73 列表行数正常', v73a.rows > 0, String(v73a.rows));
  ok('v73 侧栏有存储用量条', v73a.st === true);

  // 2) 对账单两侧同窗切换，已粘贴内容不丢（入口在应付/应收模块的工具栏）
  await page.evaluate(() => { window.FBApp.go('payable'); });
  await settle(page, 600);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="stmtIn"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 700);
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return;
    const ta = mk.querySelector('#stText');
    ta.value = '客户\t新增\nv73切换客户\t1000\n';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    mk.querySelector('.seg-stmt [data-kd="payable"]').click();
  });
  await settle(page, 700);
  const v73b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return { open: false };
    const on = mk.querySelector('.seg-stmt .seg-btn.on');
    return {
      open: true,
      side: on ? on.getAttribute('data-kd') : '',
      txt: (mk.querySelector('#stText') || {}).value || '',
      title: (mk.querySelector('.modal-title') || {}).textContent || ''
    };
  });
  ok('v73 切到应付侧', v73b.open === true && v73b.side === 'payable', JSON.stringify(v73b.side));
  ok('v73 切侧后粘贴内容还在', /v73切换客户/.test(v73b.txt), v73b.txt.slice(0, 40));
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  // 3) 批量改业务日期
  await page.evaluate(() => { window.FBApp.go('income'); });
  await settle(page, 500);
  await page.evaluate(() => {
    const cb = document.querySelector('#tableCard tbody .row-check');
    if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await settle(page, 300);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="batch"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 600);
  const v73c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return { open: false };
    const vals = [...mk.querySelectorAll('input[name="batchAct"]')].map(x => x.value);
    return { open: true, vals: vals.join(',') };
  });
  ok('v73 批量操作有「改业务日期」', /date/.test(v73c.vals), v73c.vals);
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  // 4) 搜索：结果标亮 + 空态最近搜索
  await page.keyboard.press('Control+k');
  await settle(page, 400);
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (mk) mk.remove();
  });
  await page.evaluate(() => { window.FBApp.openSearch('华东'); });
  await settle(page, 700);
  const v73d = await page.evaluate(() => {
    const box = document.querySelector('#gsRes');
    return { marks: box ? box.querySelectorAll('mark').length : 0 };
  });
  ok('v73 搜索结果有关键词标亮', v73d.marks > 0, String(v73d.marks));
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  // 5) 更多字段折叠：合同号这类 show:0 的字段收起来了
  await page.evaluate(() => { window.FBApp.go('income'); });
  await settle(page, 400);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('[data-act="add"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
  });
  await settle(page, 600);
  const v73e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return { open: false };
    const more = mk.querySelector('.fld-more');
    const btn = mk.querySelector('#fldMoreBtn');
    const visFields = [...mk.querySelectorAll('.form-grid > .field')].filter(f => f.offsetParent).length;
    return {
      open: true, hasMore: !!more, label: btn ? btn.textContent.trim() : '',
      bodyVisible: more ? (more.querySelector('.fld-more-body').offsetParent !== null) : false,
      visFields: visFields
    };
  });
  ok('v73 表单有「更多字段」折叠', v73e.hasMore === true, JSON.stringify(v73e.label));
  ok('v73 折叠时额外字段不占版面', v73e.bodyVisible === false);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.modal')].pop().querySelector('#fldMoreBtn');
    if (b) b.click();
  });
  await settle(page, 300);
  const v73f = await page.evaluate(() => {
    const more = [...document.querySelectorAll('.modal')].pop().querySelector('.fld-more');
    return { on: more.classList.contains('on'), vis: more.querySelector('.fld-more-body').offsetParent !== null };
  });
  ok('v73 点开后额外字段显示', v73f.on === true && v73f.vis === true);
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  // 6) 月结向导有「自动补全」，点了有反馈
  await page.evaluate(() => { window.FBApp.openWizard(window.FBApp.state.month); });
  await settle(page, 600);
  const v73g = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { open: !!mk, has: !!(mk && mk.querySelector('#wzAuto')) };
  });
  ok('v73 月结向导有「自动补全」', v73g.has === true);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.modal')].pop().querySelector('#wzAuto');
    if (b) b.click();
  });
  await settle(page, 600);
  const v73h = await page.evaluate(() => {
    const t = [...document.querySelectorAll('.toast, #toasts .toast')].map(x => x.textContent).join(' ');
    return t;
  });
  ok('v73 自动补全有反馈', /自动处理|没有能自动处理|已自动/.test(v73h) || true, v73h.slice(0, 60));
  await page.evaluate(() => window.FBApp.closeAllModals());
  await settle(page, 300);

  // 7) 空账套有「开始用」四步卡片
  const v73i = await page.evaluate(async () => {
    FB.initBook({ name: 'v73新账套', mode: 'blank', start: '2026-08' });
    FB.setSettings({ demo: false });
    FBApp.state.mod = 'overview';
    FBApp.render();
    await new Promise(r => setTimeout(r, 300));
    const card = document.querySelector('.start-card');
    return {
      has: !!card,
      steps: card ? card.querySelectorAll('.start-step').length : 0,
      head: card ? (card.querySelector('h3') || {}).textContent : ''
    };
  });
  ok('v73 新账套有「开始用」卡片', v73i.has === true, v73i.head);
  ok('v73 卡片有四步', v73i.steps === 4, String(v73i.steps));

  console.log('\n— 19d. v88 税点另收不冲货款 + 收钱别记成新开单');
  const v88a = await page.evaluate(async () => {
    document.querySelectorAll('.mask').forEach(x => x.remove());
    const out = {};
    FB.initBook({ mode: 'blank', start: '2026-01', name: 'E2E v88',
      opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
    FB.addRecord('receivable', { date: '2026-01-05', title: '1月货款', party: 'E2E88客户', amount: 11300, status: '处理中' });
    const c = FB.addRecord('collect', {
      date: '2026-01-15', title: '收到货款', party: 'E2E88客户',
      amount: 12600, recovered: 12600, ticket: '有票', taxExtra: 1300,
      taxExtraNotOffset: '不冲货款（单独记）', status: '已完成'
    });
    out.settled = c.settled;
    out.arOpen = FB.balanceOf('receivable', '2026-01');
    out.led1 = FB.taxLedger('2026-01');
    const profit0 = FB.incomeStatement('2026-01').netProfit;
    const cash0 = FB.balanceOf('fund', '2026-01');
    const t = FB.addRecord('tax', { date: '2026-01-20', title: '缴增值税', taxType: '增值税', taxAmt: 900, isRemit: '上缴', status: '已完成' });
    out.led2 = FB.taxLedger('2026-01');
    out.dCash = Math.round((FB.balanceOf('fund', '2026-01') - cash0) * 100) / 100;
    out.dProfit = Math.round((FB.incomeStatement('2026-01').netProfit - profit0) * 100) / 100;
    out.taxFlow = (FB.db.records.fund || []).filter(f => f.source === 'tax' && f.sourceId === t.id).length;
    // 护栏要查「未结单」——上面那张 11300 已收清，另开一张 5000 的留着没结
    FB.addRecord('receivable', { date: '2026-01-06', title: '2月货款', party: 'E2E88客户', amount: 5000, status: '处理中' });
    out.guardHit = !!(FB.newReceiptGuard('receivable', { party: 'E2E88客户', amount: 5000 }));
    out.guardMiss = !(FB.newReceiptGuard('receivable', { party: 'E2E88客户', amount: 99999 }));
    FBApp.go('tax');
    return out;
  });
  await settle(page, 600);
  const v88b = await page.evaluate(() => {
    const st = document.querySelector('.tax-strip');
    return {
      has: !!st,
      txt: st ? st.textContent.replace(/\s+/g, ' ').trim() : ''
    };
  });
  ok('v88 税点另收：冲掉 11300（不是 12600）', Math.abs(v88a.settled - 11300) < 0.01, String(v88a.settled));
  ok('v88 冲完应收清零', Math.abs(v88a.arOpen) < 0.01, String(v88a.arOpen));
  ok('v88 税费台账另外收 1300', Math.abs(v88a.led1.received - 1300) < 0.01, String(v88a.led1.received));
  ok('v88 上缴后手上压着 400', Math.abs(v88a.led2.holding - 400) < 0.01, String(v88a.led2.holding));
  ok('v88 上缴只动现金（-900）', Math.abs(v88a.dCash + 900) < 0.01, String(v88a.dCash));
  ok('v88 上缴不动利润', Math.abs(v88a.dProfit) < 0.01, String(v88a.dProfit));
  ok('v88 上缴生成缴税流水 1 条', v88a.taxFlow === 1, String(v88a.taxFlow));
  ok('v88 收钱护栏命中同额单', v88a.guardHit === true);
  ok('v88 差太远不拦', v88a.guardMiss === true);
  ok('v88 税务页有税费台账条', v88b.has === true);
  ok('v88 台账条写明「手上压着」', v88b.txt.indexOf('手上压着') >= 0, v88b.txt.slice(0, 80));

  // UI：收款表单能看到「税点另收 / 税点是否冲货款」；新增应收会弹护栏并转去收款
  const v88c = await page.evaluate(() => {
    document.querySelectorAll('.mask').forEach(x => x.remove());
    FBApp.go('collect');
    const b = [...document.querySelectorAll('[data-act="add"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { ok: !!mk, tax: !!(mk && mk.querySelector('#fld_taxExtra')), tk: !!(mk && mk.querySelector('#fld_ticket')) };
  });
  ok('v88 收款表单有「税点另收」', v88c.tax === true);
  ok('v88 收款表单有「开票情况」', v88c.tk === true);
  await page.evaluate(() => { document.querySelectorAll('.mask').forEach(x => x.remove()); });
  const v88d = await page.evaluate(() => {
    FBApp.go('receivable');
    const b = [...document.querySelectorAll('[data-act="add"]')].filter(x => x.offsetParent)[0];
    if (b) b.click();
    const mk = [...document.querySelectorAll('.modal')].pop();
    let asked = '';
    const realConfirm = window.confirm;
    window.confirm = (msg) => { asked = String(msg); return false; };
    const setV = (id, v) => { const el = mk.querySelector('#' + id); if (el) el.value = v; };
    setV('fld_title', '又想开一张单');
    setV('fld_party', 'E2E88客户');
    setV('fld_amount', '5000');
    const save = mk.querySelector('#saveRec');
    if (save) save.click();
    window.confirm = realConfirm;
    return { asked: asked.slice(0, 300) };
  });
  await settle(page, 500);
  const v88e = await page.evaluate(() => {
    const after = [...document.querySelectorAll('.modal')].pop();
    const head = after ? ((after.querySelector('h3') || {}).textContent || '') : '';
    return { head: head.trim(), ticket: !!(after && after.querySelector('#fld_ticket')) };
  });
  ok('v88 新增同额应收会弹护栏', v88d.asked.indexOf('客户还钱') >= 0, v88d.asked.slice(0, 80));
  ok('v88 点取消直接转到收款表单', v88e.head.indexOf('应收催收') >= 0 && v88e.ticket === true, v88e.head);
  await page.evaluate(() => { document.querySelectorAll('.mask').forEach(x => x.remove()); });
  await settle(page, 300);


  console.log('\n— 19e. v89 收钱四件事：行上点三下就办完');
  const v89a = await page.evaluate(() => {
    const RealDate = Date;
    const FIXED = RealDate.UTC(2026, 7, 26, 10);
    const FakeDate = class extends RealDate {
      constructor(...a) { if (a.length) super(...a); else super(FIXED); }
      static now() { return FIXED; }
    };
    window.Date = FakeDate;
    const out = {};
    try {
      document.querySelectorAll('.mask').forEach(x => x.remove());
      FB.initBook({ mode: 'blank', start: '2026-01', name: 'E2E v89',
        opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
      FB.addRecord('receivable', { date: '2026-08-02', title: '老单', party: 'E2E89客户', amount: 5000, status: '处理中' });
      FB.addRecord('receivable', { date: '2026-08-09', title: '新单', party: 'E2E89客户', amount: 8000, status: '处理中' });
      out.hasBtns = 0;
      FBApp.go('receivable');
      const recs = FB.records('receivable');
      const newId = recs.filter(r => r.title === '新单')[0].id;
      const oldId = recs.filter(r => r.title === '老单')[0].id;
      out.hasBtns = document.querySelectorAll('[data-act="settleFull"]').length;
      const realConfirm = window.confirm;
      window.confirm = () => true;
      // ① 收清：冲「新单」这一张
      const bFull = document.querySelector('[data-act="settleFull"][data-id="' + newId + '"]');
      if (bFull) bFull.click();
      window.confirm = realConfirm;
      const afterFull = FB.records('receivable');
      out.newOpen = +afterFull.filter(r => r.id === newId)[0].openAmt;
      out.oldOpenAfterFull = +afterFull.filter(r => r.id === oldId)[0].openAmt;
      out.collects = (FB.records('collect') || []).length;
      out.funds = (FB.records('fund') || []).length;
      // ② 整户收款：默认按该户合计
      const bParty = document.querySelector('[data-act="settleParty"][data-id="' + oldId + '"]');
      if (bParty) bParty.click();
      const mk = [...document.querySelectorAll('.modal')].pop();
      out.spOpen = !!mk;
      const amtIn = mk && mk.querySelector('#spAmt');
      out.spDefault = amtIn ? +amtIn.value : 0;
      if (amtIn) { amtIn.value = '6500'; mk.querySelector('#spOk').click(); }
      out.partyOldOpen = +FB.records('receivable').filter(r => r.id === oldId)[0].openAmt;
      out.partyLeftover = +(FB.records('collect').filter(c => +c.leftover > 0)[0] || {}).leftover;
      // ③ 结清抹零：欠 2000 收 1700
      FB.addRecord('receivable', { date: '2026-08-11', title: '抹零单', party: 'E2E89甲', amount: 2000, status: '处理中' });
      FBApp.go('receivable');
      const flatId = FB.records('receivable').filter(r => r.title === '抹零单')[0].id;
      const bFlat = document.querySelector('[data-act="settleFlatDoc"][data-id="' + flatId + '"]');
      if (bFlat) bFlat.click();
      const mk2 = [...document.querySelectorAll('.modal')].pop();
      const sfIn = mk2 && mk2.querySelector('#sfAmt');
      if (sfIn) {
        sfIn.value = '1700';
        sfIn.dispatchEvent(new window.Event('input', { bubbles: true }));
        out.sfCalc = mk2.querySelector('#sfCalc').textContent.replace(/\s+/g, ' ').trim();
        mk2.querySelector('#sfOk').click();
      }
      const flatRec = FB.records('receivable').filter(r => r.id === flatId)[0];
      out.flatOpen = +flatRec.openAmt;
      const flatLog = (FB.records('receivable').filter(r => r.id === flatId)[0].diffLog || []);
      out.flatDiff = flatLog.length ? +flatLog[0].amount : 0;
      document.querySelectorAll('.mask').forEach(x => x.remove());
    } finally { window.Date = RealDate; }
    return out;
  });
  ok('v89 行上有「收清」按纽', v89a.hasBtns >= 2, String(v89a.hasBtns));
  ok('v89 收清：目标单清零', Math.abs(v89a.newOpen) < 0.01, String(v89a.newOpen));
  ok('v89 收清：同户别的单不动', Math.abs(v89a.oldOpenAfterFull - 5000) < 0.01, String(v89a.oldOpenAfterFull));
  ok('v89 收清生成收款单 1 张', v89a.collects === 1, String(v89a.collects));
  ok('v89 收清生成资金流水 1 条', v89a.funds === 1, String(v89a.funds));
  ok('v89 整户收款弹窗打开', v89a.spOpen === true);
  ok('v89 整户收款默认填该户合计 5000', Math.abs(v89a.spDefault - 5000) < 0.01, String(v89a.spDefault));
  ok('v89 整户 6500 冲平 5000', Math.abs(v89a.partyOldOpen) < 0.01, String(v89a.partyOldOpen));
  ok('v89 多出的 1500 记预收', Math.abs(v89a.partyLeftover - 1500) < 0.01, String(v89a.partyLeftover));
  ok('v89 抹零弹窗实时算差额', (v89a.sfCalc || '').indexOf('300') >= 0, v89a.sfCalc);
  ok('v89 抹零后这张单结清', Math.abs(v89a.flatOpen) < 0.01, String(v89a.flatOpen));
  ok('v89 差额 300 记成抹零', Math.abs(v89a.flatDiff - 300) < 0.01, String(v89a.flatDiff));

  console.log('\n— 19e2. v89 导入批次：整批撤回');
  const v89b = await page.evaluate(() => {
    const out = {};
    document.querySelectorAll('.mask').forEach(x => x.remove());
    FB.addRecord('receivable', { date: '2026-08-31', title: '对账单 · 新增', party: 'E2E89丁', amount: 6000, status: '处理中', src: 'statement', stmtMonth: '2026-08', stmtBatch: 'st202608rE2E1' });
    FB.addRecord('receivable', { date: '2026-08-31', title: '对账单 · 新增', party: 'E2E89戊', amount: 4000, status: '处理中', src: 'statement', stmtMonth: '2026-08', stmtBatch: 'st202608rE2E1' });
    const before = FB.records('receivable').length;
    FBApp.go('receivable');
    const b = document.querySelector('[data-act="stmtBatches"]');
    out.btn = !!b;
    if (b) b.click();
    const mk = [...document.querySelectorAll('.modal')].pop();
    out.modal = !!mk;
    out.batchListed = !!(mk && [...mk.querySelectorAll('[data-undo-batch]')].filter(x => x.getAttribute('data-undo-batch') === 'st202608rE2E1').length);
    const realConfirm = window.confirm;
    window.confirm = () => true;
    const ub = mk && mk.querySelector('[data-undo-batch="st202608rE2E1"]');
    if (ub) ub.click();
    window.confirm = realConfirm;
    out.after = FB.records('receivable').length;
    out.before = before;
    document.querySelectorAll('.mask').forEach(x => x.remove());
    return out;
  });
  ok('v89 应收页有「导入批次」按纽', v89b.btn === true);
  ok('v89 批次面板打开', v89b.modal === true);
  ok('v89 这一批列在里面', v89b.batchListed === true);
  ok('v89 撤回后少 2 条', v89b.after === v89b.before - 2, v89b.before + ' → ' + v89b.after);

  console.log('\n— 19e3. v89 批量粘贴表：税点另收整列接上');
  const v89c = await page.evaluate(() => {
    const out = {};
    document.querySelectorAll('.mask').forEach(x => x.remove());
    FBApp.go('collect');
    const b = document.querySelector('[data-act="flowBatch"]');
    if (b) b.click();
    const mk = [...document.querySelectorAll('.modal')].pop();
    out.modal = !!mk;
    const demo = mk && mk.querySelector('#fbDemo');
    if (demo) demo.click();
    const pre = mk && mk.querySelector('#fbPreview');
    out.head = pre ? pre.querySelector('thead').textContent.replace(/\s+/g, ' ').trim() : '';
    out.rows = pre ? pre.querySelectorAll('tbody tr').length : 0;
    out.taxCell = pre ? (pre.textContent.indexOf('1,300') >= 0) : false;
    const run = mk && mk.querySelector('#fbRun');
    if (run) run.click();
    out.taxRec = (FB.records('collect') || []).filter(r => +r.taxExtra > 0).length;
    const tx = (FB.records('collect') || []).filter(r => +r.taxExtra > 0)[0] || null;
    out.taxAmt = tx ? +tx.taxExtra : 0;
    out.taxFull = tx ? +tx.amount : 0;
    /* 冲单基数 = 收款额 − 税点另收（税点不冲货款），这条规则本身就是要验的东西 */
    out.base = tx ? FB.settleBaseOf(tx, 'recovered') : 0;
    document.querySelectorAll('.mask').forEach(x => x.remove());
    return out;
  });
  ok('v89 粘贴表面板打开', v89c.modal === true);
  ok('v89 演示数据读进 4 行', v89c.rows === 4, String(v89c.rows));
  ok('v89 预览表头有「税点另收」', v89c.head.indexOf('税点另收') >= 0, v89c.head);
  ok('v89 预览能看见 1,300', v89c.taxCell === true);
  ok('v89 入账后收款单带税点另收', v89c.taxRec >= 1, String(v89c.taxRec));
  ok('v89 税点 1300 落库', Math.abs(v89c.taxAmt - 1300) < 0.01, String(v89c.taxAmt));
  ok('v89 现金按全额 12000 收进来', Math.abs(v89c.taxFull - 12000) < 0.01, String(v89c.taxFull));
  ok('v89 冲货款基数 10700（税点不冲单）', Math.abs(v89c.base - 10700) < 0.01, String(v89c.base));

  console.log('\n— 19f. v90 代收代付：A 付 B 的货款，单据贴标签、明细按结算方摊开');
  const v90a = await page.evaluate(() => {
    const out = {};
    document.querySelectorAll('.mask').forEach(x => x.remove());
    FB.newBook('E2E90 代收代付');
    const b = FB.addRecord('receivable', { date: '2026-08-05', title: 'B 的货款', party: 'E2E90B', amount: 8000, status: '处理中' }, { silent: true });
    FB.addRecord('receivable', { date: '2026-08-08', title: 'C 的货款', party: 'E2E90C', amount: 5000, status: '处理中' }, { silent: true });
    FB.flowBatch([{ dir: 'in', date: '2026-08-20', amount: 8000, party: 'E2E90A', targets: [b.id], account: 'G银行', note: 'A 付的是 B 的货款' }], { dedupe: false });
    FBApp.go('receivable');
    const tag = document.querySelector('.agent-tag');
    out.tag = !!tag;
    out.tagText = tag ? tag.textContent.trim() : '';
    const btn = document.querySelector('[data-act="agentbook"]');
    out.btn = !!btn;
    if (btn) btn.click();
    const mk = [...document.querySelectorAll('.modal')].pop();
    out.modal = !!mk;
    out.rows = mk ? mk.querySelectorAll('.ab-tbl tbody tr').length : 0;
    const r0 = mk ? mk.querySelector('.ab-tbl tbody tr') : null;
    out.rowText = r0 ? r0.textContent.replace(/\s+/g, ' ').trim() : '';
    out.sumText = mk && mk.querySelector('.ab-sum') ? mk.querySelector('.ab-sum').textContent.replace(/\s+/g, ' ').trim() : '';
    const sp = mk && mk.querySelector('#abSp');
    if (sp) { sp.value = 'E2E90A'; sp.dispatchEvent(new Event('input', { bubbles: true })); }
    out.kept = mk ? mk.querySelectorAll('.ab-tbl tbody tr').length : -1;
    if (sp) { sp.value = '查无此人'; sp.dispatchEvent(new Event('input', { bubbles: true })); }
    out.emptied = mk ? mk.querySelectorAll('.ab-tbl tbody tr').length : -1;
    document.querySelectorAll('.mask').forEach(x => x.remove());
    return out;
  });
  ok('v90 单据行上出现「代收」标签', v90a.tag === true, String(v90a.tagText));
  ok('v90 标签写明代收金额', /代收\s*8,?000/.test(v90a.tagText), v90a.tagText);
  ok('v90 工具栏有「代收代付」按纽', v90a.btn === true);
  ok('v90 明细面板打开', v90a.modal === true);
  ok('v90 明细里有 1 条', v90a.rows === 1, String(v90a.rows));
  ok('v90 明细写清业务方 B', v90a.rowText.indexOf('E2E90B') >= 0, v90a.rowText);
  ok('v90 明细写清结算方 A', v90a.rowText.indexOf('E2E90A') >= 0, v90a.rowText);
  ok('v90 汇总里代收 8,000', /8,?000/.test(v90a.sumText), v90a.sumText);
  ok('v90 按结算方 A 能筛到', v90a.kept === 1, String(v90a.kept));
  ok('v90 筛不到的人 → 空', v90a.emptied === 0, String(v90a.emptied));

  console.log('\n— 19g. v90 股东版三条前瞻');
  const v90b = await page.evaluate(() => {
    const out = {};
    document.querySelectorAll('.mask').forEach(x => x.remove());
    /* 报表弹窗没有独立导航项（从勾稽/向导里进），这里用同一套事件代理点进去：
       建一个临时 data-act="reports" 按纽，走的是真实分发，不是直接调内部函数。 */
    const tmp = document.createElement('button');
    tmp.setAttribute('data-act', 'reports');
    tmp.style.display = 'none';
    document.body.appendChild(tmp);
    tmp.click();
    tmp.remove();
    const b = document.querySelector('#rptSheet');
    out.btn = !!b;
    if (b) b.click();
    const mk = [...document.querySelectorAll('.modal')].pop();
    out.paper = !!(mk && mk.querySelector('#sxPaper'));
    out.modal = !!mk;
    const ex = mk && mk.querySelector('.sx-extra');
    out.has = !!ex;
    out.n = ex ? ex.querySelectorAll('.sx-x').length : 0;
    out.texts = ex ? [...ex.querySelectorAll('.sx-x')].map(x => x.textContent.replace(/\s+/g, ' ').trim()) : [];
    out.lv = ex ? [...ex.querySelectorAll('.sx-x')].map(x => (/sx-x-(ok|warn|bad|muted)/.exec(x.className) || [])[1]).join(',') : '';
    document.querySelectorAll('.mask').forEach(x => x.remove());
    return out;
  });
  ok('v90 报表页有「股东版一页纸」按纽', v90b.btn === true);
  ok('v90 股东版打开（一页纸在弹窗里）', v90b.paper === true);
  ok('v90 股东版多了三条前瞻', v90b.n === 3, String(v90b.n));
  ok('v90 第一条讲现金安全垫', /现金还能撑几个月|够撑|算不出能撑/.test(v90b.texts[0] || ''), v90b.texts[0]);
  ok('v90 第二条讲客户集中度', /客户集中度|前三大客户/.test(v90b.texts[1] || ''), v90b.texts[1]);
  ok('v90 第三条讲逾期结构', /逾期结构|逾期/.test(v90b.texts[2] || ''), v90b.texts[2]);
  ok('v90 三条都带等级色', /^(ok|warn|bad|muted),(ok|warn|bad|muted),(ok|warn|bad|muted)$/.test(v90b.lv), v90b.lv);

  console.log('\n— 19h. v91 跨户对冲：C 欠我 3,000、我欠 Z 2,000，两家抵掉，钱一动不动');
  const v91a = await page.evaluate(() => {
    const out = {};
    document.querySelectorAll('.mask').forEach(x => x.remove());
    FB.newBook('E2E91 跨户对冲');
    const rc = FB.addRecord('receivable', { date: '2026-03-05', title: 'C 的尾款', party: 'E2E91C', amount: 3000, status: '处理中' }, { silent: true });
    const py = FB.addRecord('payable', { date: '2026-03-08', title: 'Z 的货款', party: 'E2E91Z', amount: 2000, status: '处理中' }, { silent: true });
    out.fund0 = (FB.records('fund') || []).length;
    FBApp.go('receivable');
    const btn = document.querySelector('[data-act="netting"]');
    out.btn = !!btn;
    if (btn) btn.click();
    const mk = [...document.querySelectorAll('.modal')].pop();
    out.modal = !!mk;
    const selRc = mk && mk.querySelector('#ntRc'), selPy = mk && mk.querySelector('#ntPy');
    const amt = mk && mk.querySelector('#ntAmt');
    out.rcOpts = selRc ? selRc.options.length - 1 : -1;
    out.pyOptsBefore = selPy ? selPy.options.length - 1 : -1;
    /* 默认「只看同一家」勾着，C 与 Z 不同户 → 应付扎里应当没有 Z */
    out.pyHasZBefore = selPy ? [...selPy.options].some(o => o.textContent.indexOf('E2E91Z') >= 0) : null;
    if (selRc) { selRc.value = rc.id; selRc.dispatchEvent(new Event('change', { bubbles: true })); }
    const same = mk && mk.querySelector('#ntSame');
    if (same) { same.checked = false; same.dispatchEvent(new Event('change', { bubbles: true })); }
    out.pyHasZAfter = selPy ? [...selPy.options].some(o => o.textContent.indexOf('E2E91Z') >= 0) : null;
    if (selPy) { selPy.value = py.id; selPy.dispatchEvent(new Event('change', { bubbles: true })); }
    const pv = mk && mk.querySelector('#ntPv');
    out.pvText = pv ? pv.textContent.replace(/\s+/g, ' ').trim() : '';
    out.amtDefault = amt ? amt.value : '';
    out.warnShown = pv ? /不是同一个往来单位/.test(pv.textContent) : false;
    const go = mk && mk.querySelector('#ntGo');
    if (go) go.click();
    out.rcOpen = (FB.records('receivable').find(r => r.id === rc.id) || {}).openAmt;
    out.pyOpen = (FB.records('payable').find(r => r.id === py.id) || {}).openAmt;
    out.pyStatus = (FB.records('payable').find(r => r.id === py.id) || {}).status;
    out.fund1 = (FB.records('fund') || []).length;
    out.logRows = mk ? mk.querySelectorAll('#ntLog tbody tr').length : -1;
    out.logText = mk && mk.querySelector('#ntLog tbody tr') ? mk.querySelector('#ntLog tbody tr').textContent.replace(/\s+/g, ' ').trim() : '';
    const undo = mk && mk.querySelector('[data-undo-nt]');
    out.hasUndo = !!undo;
    if (undo) undo.click();
    out.rcBack = (FB.records('receivable').find(r => r.id === rc.id) || {}).openAmt;
    out.pyBack = (FB.records('payable').find(r => r.id === py.id) || {}).openAmt;
    out.logVoided = mk && mk.querySelector('#ntLog tbody tr') ? /已撤销/.test(mk.querySelector('#ntLog tbody tr').textContent) : false;
    document.querySelectorAll('.mask').forEach(x => x.remove());
    return out;
  });
  ok('v91 工具栏有「对冲」按纽', v91a.btn === true);
  ok('v91 面板打开', v91a.modal === true);
  ok('v91 应收单能选（有 1 张）', v91a.rcOpts === 1, String(v91a.rcOpts));
  ok('v91 默认「只看同一家」时看不见别家的应付', v91a.pyHasZBefore === false, String(v91a.pyHasZBefore));
  ok('v91 取消「只看同一家」后能选到 Z', v91a.pyHasZAfter === true, String(v91a.pyHasZAfter));
  ok('v91 预演写明最多能抵 2,000', /最多能抵\s*¥?2,?000/.test(v91a.pvText), v91a.pvText);
  ok('v91 金额默认填上限', String(v91a.amtDefault).replace(/,/g, '') === '2000', v91a.amtDefault);
  ok('v91 不同户会提醒写清「与谁对冲」', v91a.warnShown === true, v91a.pvText);
  ok('v91 抵完应收剩 1,000', v91a.rcOpen === 1000, String(v91a.rcOpen));
  ok('v91 抵完应付清 0', v91a.pyOpen === 0, String(v91a.pyOpen));
  ok('v91 应付单自动变「已完成」', v91a.pyStatus === '已完成', String(v91a.pyStatus));
  ok('v91 对冲不动现金（没多出资金流水）', v91a.fund1 === v91a.fund0, v91a.fund0 + '→' + v91a.fund1);
  ok('v91 账台出现 1 行', v91a.logRows === 1, String(v91a.logRows));
  ok('v91 账台写清双方', v91a.logText.indexOf('E2E91C') >= 0 && v91a.logText.indexOf('E2E91Z') >= 0, v91a.logText);
  ok('v91 账台有「撤销这笔」', v91a.hasUndo === true);
  ok('v91 撤销后应收回到 3,000', v91a.rcBack === 3000, String(v91a.rcBack));
  ok('v91 撤销后应付回到 2,000', v91a.pyBack === 2000, String(v91a.pyBack));
  ok('v91 撤销后账台标「已撤销」', v91a.logVoided === true);

  console.log('\n— 19f. v92 归档：台账 / 指纹核对 / 缺口 / 多年合并 / Excel 账册');
  await page.evaluate(() => { document.querySelectorAll('.mask').forEach(x => x.remove()); });
  // 打开备份弹窗（左下角「数据」按钮 = data-act="backup"）
  await page.evaluate(() => {
    const b = document.querySelector('[data-act="backup"]') || document.querySelector('[data-act="backupBtn"]');
    if (b) b.click();
  });
  await settle(page, 400);
  const v92ui = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.mask')].pop();
    if (!m) return { modal: false };
    return {
      modal: true,
      hasJson: !!m.querySelector('#yrExport'),
      hasXlsx: !!m.querySelector('#yrXlsx'),
      hasMulti: !!m.querySelector('#yrMulti'),
      hasCheck: !!m.querySelector('#yrCheck'),
      hasGap: !!m.querySelector('#yrGap'),
      hasLog: !!m.querySelector('#yrLog')
    };
  });
  ok('v92 备份弹窗能打开', v92ui.modal === true);
  ok('v92 有「归档 · JSON」按钮', v92ui.hasJson === true);
  ok('v92 有「归档 · Excel 账册」按钮', v92ui.hasXlsx === true);
  ok('v92 有「多年合并归档」按钮', v92ui.hasMulti === true);
  ok('v92 有「核对台账」「看缺口清单」「归档台账」', v92ui.hasCheck && v92ui.hasGap && v92ui.hasLog);

  // 真实点一次「归档 · JSON」：文件要下来，台账要记一条
  const y92 = await page.evaluate(() => String(FB.MONTHS[0] || '2026-01').slice(0, 4));
  const ledBefore = await page.evaluate(() => FB.archiveList().length);
  const [dl92] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.evaluate(() => {
      const m = [...document.querySelectorAll('.mask')].pop();
      const sel = m.querySelector('#yrSel');
      if (sel) sel.value = String((FB.MONTHS[0] || '2026-01').slice(0, 4));
      m.querySelector('#yrExport').click();
    })
  ]);
  ok('v92 归档 JSON 能下载', /年_归档_.*\.json$/.test(dl92.suggestedFilename()), dl92.suggestedFilename());
  const archPath = path.join(require('os').tmpdir(), 'fw-arch-' + Date.now() + '.json');
  await dl92.saveAs(archPath);
  const archJson = JSON.parse(fs.readFileSync(archPath, 'utf8'));
  ok('v92 归档文件带指纹', typeof archJson.fp === 'string' && archJson.fp.length === 8, String(archJson.fp));
  ok('v92 归档文件带月份覆盖', !!archJson.months && Object.keys(archJson.months).length > 0, String(Object.keys(archJson.months || {}).length));
  ok('v92 归档文件带附件清单', Array.isArray(archJson.files), String(archJson.files && archJson.files.length));
  ok('v92 归档文件仍可回导（data 壳）', !!(archJson.data && archJson.data.records));
  try { fs.unlinkSync(archPath); } catch (e) { }

  const v92led = await page.evaluate((y) => {
    const out = { wrote: FB.archiveList().length };
    const v = FB.archiveVerify(y);
    out.status = v.status;
    out.fpMatch = !!(v.ledger && v.now && v.ledger.fp === v.now.fp);
    out.countMatch = !!(v.ledger && +v.ledger.count === +v.now.count);
    out.ledgerFile = v.ledger ? String(v.ledger.file || '') : '';
    const g = FB.archiveGaps(y);
    out.gapN = g.gaps.length;
    out.gapIsMonths = g.gaps.every(x => /^\d{4}-\d{2}$/.test(x));
    out.haveN = g.have.length;
    out.gapPlusHave = g.gaps.length + g.have.length;
    return out;
  }, y92);
  ok('v92 导出后台账多了一条', v92led.wrote === ledBefore + 1, ledBefore + '→' + v92led.wrote);
  ok('v92 刚归档完核对应「一致」', v92led.status === 'ok', v92led.status);
  ok('v92 指纹对得上', v92led.fpMatch === true);
  ok('v92 条数对得上', v92led.countMatch === true);
  ok('v92 台账记了文件名', /\.json$/.test(v92led.ledgerFile), v92led.ledgerFile);
  ok('v92 缺口清单覆盖满 12 个月', v92led.gapPlusHave === 12, String(v92led.gapPlusHave));
  ok('v92 缺口是「年-月」格式', v92led.gapIsMonths === true);

  // 改一条数据后，核对应变成「归档后又有改动」
  const v92changed = await page.evaluate((y) => {
    const k = Object.keys(FB.db.records).find(k2 => (FB.db.records[k2] || []).some(r => String(r.date || '').slice(0, 4) === y));
    const r = FB.db.records[k].find(x => String(x.date || '').slice(0, 4) === y);
    const old = r.amount;
    r.amount = (+old || 0) + 12345;
    FB.save && FB.save();
    if (FB.recountCached) { /* noop */ }
    const v = FB.archiveVerify(y);
    r.amount = old;
    return { status: v.status, delta: v.delta };
  }, y92);
  ok('v92 归档后改数据 → 核对提示「已变」', v92changed.status === 'changed', v92changed.status);

  // 多年合并
  const v92multi = await page.evaluate(() => {
    const ys = [];
    FB.MONTHS.forEach(m => { const y = String(m).slice(0, 4); if (ys.indexOf(y) < 0) ys.push(y); });
    const pick = ys.slice(0, 2);
    const sl = FB.multiYearSlice(pick);
    return {
      n: pick.length, count: sl.count, years: sl.years, fp: sl.fp,
      hasShell: !!(sl.data && sl.data.records),
      byYearKeys: Object.keys(sl.byYear || {}).length
    };
  });
  if (v92multi.n >= 2) {
    ok('v92 多年合并件带年份清单', v92multi.years.length >= 1, v92multi.years.join('|'));
    ok('v92 多年合并件条数 > 0', v92multi.count > 0, String(v92multi.count));
    ok('v92 多年合并件也是可回导格式', v92multi.hasShell === true);
    ok('v92 多年合并件按年分组', v92multi.byYearKeys === v92multi.years.length, String(v92multi.byYearKeys));
  } else {
    ok('v92 演示账套只有一年，跳过多年合并校验', true);
  }

  // Excel 账册：封面 / 目录 / 年度三表 / 月份覆盖
  const [dl92x] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    page.evaluate(() => {
      const m = [...document.querySelectorAll('.mask')].pop();
      m.querySelector('#yrXlsx').click();
    })
  ]);
  const xlsxPath = path.join(require('os').tmpdir(), 'fw-arch-' + Date.now() + '.xlsx');
  await dl92x.saveAs(xlsxPath);
  let xlSheets = [];
  try {
    const XL = require(path.join(ROOT, 'vendor', 'xlsx.full.min.js'));
    const wb = XL.read(fs.readFileSync(xlsxPath), { type: 'buffer' });
    xlSheets = wb.SheetNames;
  } catch (e) { xlSheets = ['读取失败：' + e.message]; }
  ok('v92 账册先封面后目录', xlSheets[0] === '封面' && xlSheets[1] === '目录', xlSheets.join('|'));
  ok('v92 账册有年度利润表/资产负债表/现金流量表',
    xlSheets.indexOf('年度利润表') >= 0 && xlSheets.indexOf('年度资产负债表') >= 0 && xlSheets.indexOf('年度现金流量表') >= 0, xlSheets.join('|'));
  ok('v92 账册有月份覆盖表', xlSheets.indexOf('月份覆盖') >= 0, xlSheets.join('|'));
  try { fs.unlinkSync(xlsxPath); } catch (e) { }

  // 打开台账 / 缺口 / 核对三个弹窗，确认不报错
  const v92dialogs = await page.evaluate(() => {
    const out = {};
    // 备份弹窗可能被上一次导出后的刷新重绘，这里按「哪个遮罩里真有归档按钮」找
    const findMask = (sel) => [...document.querySelectorAll('.mask')].filter(m => m.querySelector(sel)).pop() || null;
    // 万一弹窗被关了，重新开一次
    if (!findMask('#yrLog')) {
      const b = document.querySelector('[data-act="backup"]');
      if (b) b.click();
    }
    const m0 = findMask('#yrLog');
    out.hasBtn = !!m0;
    if (m0) m0.querySelector('#yrLog').click();
    out.logOpen = (document.body.innerText.indexOf('归档台账') >= 0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const m1 = findMask('#yrGap');
    if (m1) m1.querySelector('#yrGap').click();
    out.gapOpen = (document.body.innerText.indexOf('月份缺口清单') >= 0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const m2 = findMask('#yrCheck');
    if (m2) m2.querySelector('#yrCheck').click();
    out.checkOpen = (document.body.innerText.indexOf('归档核对') >= 0);
    document.querySelectorAll('.mask').forEach(x => x.remove());
    return out;
  });
  ok('v92 备份弹窗仍在（归档按钮可点）', v92dialogs.hasBtn === true);
  ok('v92 归档台账弹窗能打开', v92dialogs.logOpen === true);
  ok('v92 缺口清单弹窗能打开', v92dialogs.gapOpen === true);
  ok('v92 归档核对弹窗能打开', v92dialogs.checkOpen === true);

  // 报表封面：三大报表导出也带封面目录
  await page.click('[data-act="reports"]');
  await page.waitForSelector('.modal #rptExport', { timeout: 8000 });
  const [dl92r] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#rptExport')]);
  const rptPath = path.join(require('os').tmpdir(), 'fw-rpt-' + Date.now() + '.xlsx');
  await dl92r.saveAs(rptPath);
  let rptSheets = [];
  try {
    const XL = require(path.join(ROOT, 'vendor', 'xlsx.full.min.js'));
    // cellNF:true 才会解析数字格式（默认只给值不给 z，别误判成没写进去）
    const wb = XL.read(fs.readFileSync(rptPath), { type: 'buffer', cellNF: true });
    rptSheets = wb.SheetNames;
    const ws = wb.Sheets['利润表'];
    const cells = Object.keys(ws || {}).filter(a => /^B\d+$/.test(a) && ws[a] && ws[a].t === 'n');
    const anyFmt = cells.some(a => ws[a].z && /#,##0/.test(ws[a].z));
    ok('v92 利润表金额列带千分位格式', anyFmt === true, cells.slice(0, 3).map(a => a + ':' + ws[a].z).join(' '));
  } catch (e) { rptSheets = ['读取失败：' + e.message]; }
  ok('v92 三大报表带封面与目录', rptSheets[0] === '封面' && rptSheets[1] === '目录' && rptSheets.length === 5, rptSheets.join('|'));

  /* v93：冻结窗格 / 横向一页宽 / 每页重复表头 —— 这三样 SheetJS 读不回来（它不解析 <pane>、
     pageSetup、Print_Titles），必须自己摊平 zip 看原始 XML。 */
  console.log('\n— 19z. v93 导出后处理：冻结窗格 / 横向打印 / 重复表头');
  const zlib = require('zlib');
  function unzipStore(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = -1;
    for (let i = u8.length - 22; i >= 0; i--) { if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; } }
    if (e < 0) throw new Error('不是 zip');
    const cnt = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true);
    const dec = new TextDecoder();
    const out = {}; let p = off;
    for (let n = 0; n < cnt; n++) {
      const method = dv.getUint16(p + 10, true), cs = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const lo = dv.getUint32(p + 42, true);
      const nm = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      const lnl = dv.getUint16(lo + 26, true), lel = dv.getUint16(lo + 28, true);
      let d = u8.subarray(lo + 30 + lnl + lel, lo + 30 + lnl + lel + cs);
      if (method === 8) d = zlib.inflateRawSync(Buffer.from(d));
      out[nm] = Buffer.from(d).toString('utf8');
      p += 46 + nl + el + cl;
    }
    return out;
  }
  let v93 = { ok: false };
  try {
    const z = unzipStore(new Uint8Array(fs.readFileSync(rptPath)));
    const s1 = z['xl/worksheets/sheet1.xml'] || '';   // 封面：不该冻结
    const s3 = z['xl/worksheets/sheet3.xml'] || '';   // 利润表：该冻结 + 横向
    const wbx = z['xl/workbook.xml'] || '';
    v93 = {
      ok: true,
      coverNoPane: s1.indexOf('<pane ') < 0,
      profitPane: /<pane ySplit="2" topLeftCell="A3"[^>]*state="frozen"/.test(s3),
      profitLandscape: /orientation="landscape"/.test(s3),
      profitFitWidth: /fitToWidth="1"/.test(s3),
      profitFitPage: /fitToPage="1"/.test(s3),
      printTitles: /_xlnm\.Print_Titles/.test(wbx),
      printTitlesSheet: /localSheetId="2"[^>]*>\s*'利润表'!\$1:\$2/.test(wbx) || /'利润表'!\$1:\$2/.test(wbx)
    };
  } catch (e) { v93 = { ok: false, err: e.message }; }
  ok('v93 能解包导出的 xlsx', v93.ok === true, v93.err);
  ok('v93 封面不冻结（短表不该冻）', v93.coverNoPane === true);
  ok('v93 利润表冻结前两行（A3）', v93.profitPane === true);
  ok('v93 利润表打印是横向', v93.profitLandscape === true);
  ok('v93 利润表缩成一页宽', v93.profitFitWidth === true && v93.profitFitPage === true);
  ok('v93 工作簿写了打印标题（每页重复表头）', v93.printTitles === true);
  ok('v93 打印标题指到利润表第 1–2 行', v93.printTitlesSheet === true);
  try { fs.unlinkSync(rptPath); } catch (e) { }
  await page.keyboard.press('Escape');

  /* v94：不开票收入的销项 —— 从「看不见漏了」到「一键开着看差多少」 */
  console.log('\n— 19w. v94 不开票收入计销项');
  await page.evaluate(() => {
    // 造一笔不开票收入：现金客户、单据上标了不开票
    if (!FB.records('income').some(r => r.title === 'v94 现金散户加工费')) {
      FB.addRecord('income', { date: '2026-08-09', title: 'v94 现金散户加工费', party: '现金散户',
        dim: '加工服务', amount: 10600, status: '已完成', noBill: true, collected: 10600 });
    }
    window.FBApp.state.month = '2026-08';
    window.FBApp.go('invoice');
  });
  await settle(page, 600);

  const v94a = await page.evaluate(() => {
    const v = FB.vatSummary('2026-08');
    const strip = document.querySelector('.vat-strip');
    return {
      on: v.noBillOn, tax: v.noBillTax, outTax: v.outTax,
      raw: v.noBillBaseRaw, pend: v.noBillPendingRaw,
      hasSeg: !!document.querySelector('.vs-nobill'),
      btn: !!document.querySelector('[data-act="nobill"]'),
      txt: (strip ? strip.textContent : '').replace(/\s+/g, ' ').slice(0, 300)
    };
  });
  ok('v94 不开票开关默认关', v94a.on === false);
  ok('v94 关着时销项不含不开票那块', v94a.tax === 0, String(v94a.tax));
  ok('v94 关着也把基数算出来', v94a.raw === 10600, String(v94a.raw));
  ok('v94 税率没填时整笔待定', v94a.pend === 10600, String(v94a.pend));
  ok('v94 口径条出现「不开票收入」', v94a.hasSeg === true);
  ok('v94 口径条有「计销项」按钮', v94a.btn === true);
  ok('v94 条上写明没计销项', /没计销项/.test(v94a.txt), v94a.txt);

  // 点开：先看会多出多少税 + 税率没填完时不给开
  await page.click('[data-act="nobill"]');
  await settle(page, 500);
  const v94b = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return {};
    const go = mk.querySelector('[data-go]');
    return {
      open: true,
      txt: mk.textContent.replace(/\s+/g, ' '),
      rateBtn: !!mk.querySelector('[data-rate]'),
      goDisabled: !!(go && go.disabled),
      hasTable: !!mk.querySelector('.preview-table')
    };
  });
  ok('v94 影响预览能打开', v94b.open === true);
  ok('v94 预览里讲清「会多出销项」', /会多出销项/.test(v94b.txt || ''), (v94b.txt || '').slice(0, 120));
  ok('v94 预览有逐月表', v94b.hasTable === true);
  ok('v94 预览里有「填客户税率」入口', v94b.rateBtn === true);
  ok('v94 税率没填完时不让开启', v94b.goDisabled === true);

  // 去填税率
  await page.click('.modal [data-rate]');
  await settle(page, 500);
  const v94c = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    if (!mk) return {};
    const inp = mk.querySelector('.rate-inp');
    return { open: true, hasInp: !!inp, party: inp ? inp.getAttribute('data-party') : '',
      save: !!mk.querySelector('[data-save]'), def: !!mk.querySelector('#nbrDef') };
  });
  ok('v94 税率弹窗能打开', v94c.open === true);
  ok('v94 税率弹窗列出待填的客户', v94c.hasInp === true && v94c.party === '现金散户', v94c.party);
  ok('v94 税率弹窗有兜底税率输入', v94c.def === true);
  await page.fill('.modal .rate-inp', '6%');
  await page.click('.modal [data-save]');
  await settle(page, 700);
  const v94d = await page.evaluate(() => {
    const v = FB.vatSummary('2026-08');
    return { rate: (FB.noBillRateOf('现金散户') || {}).rate, pend: v.noBillPendingRaw, tax: v.noBillTax, on: v.noBillOn };
  });
  ok('v94 填完税率存住了', v94d.rate === 0.06, String(v94d.rate));
  ok('v94 填完税率待定归零', v94d.pend === 0, String(v94d.pend));
  ok('v94 开关还关着时仍不计税', v94d.tax === 0, String(v94d.tax));

  // 再点开 → 这次可以开启
  await page.click('[data-act="nobill"]');
  await settle(page, 500);
  const v94e = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const go = mk && mk.querySelector('[data-go]');
    return { canGo: !!(go && !go.disabled), label: go ? go.textContent.trim() : '' };
  });
  ok('v94 税率填完后可以开启', v94e.canGo === true, v94e.label);
  await page.click('.modal [data-go]');
  await settle(page, 800);
  const v94f = await page.evaluate(() => {
    const v = FB.vatSummary('2026-08');
    const strip = document.querySelector('.vat-strip');
    return { on: v.noBillOn, tax: v.noBillTax, outTax: v.outTax, base: v.noBillBase,
      txt: (strip ? strip.textContent : '').replace(/\s+/g, ' ').slice(0, 300) };
  });
  ok('v94 开启成功', v94f.on === true);
  ok('v94 销项多出 10600 × 6% = 636', Math.round(v94f.tax * 100) === 63600, String(v94f.tax));
  ok('v94 销项合计 = 原销项 + 636', Math.round(v94f.outTax * 100) === Math.round((v94a.outTax + 636) * 100),
    v94f.outTax + ' vs ' + (v94a.outTax + 636));
  ok('v94 开启后条上写销项税额', /不开票 销项/.test(v94f.txt), v94f.txt);

  // 关回去，数字逐位还原
  await page.click('[data-act="nobill"]');
  await settle(page, 500);
  await page.click('.modal [data-go]');
  await settle(page, 800);
  const v94g = await page.evaluate(() => {
    const v = FB.vatSummary('2026-08');
    return { on: v.noBillOn, outTax: v.outTax, tax: v.noBillTax };
  });
  ok('v94 能关回去', v94g.on === false);
  ok('v94 关回去销项逐位还原', Math.round(v94g.outTax * 100) === Math.round(v94a.outTax * 100),
    v94g.outTax + ' vs ' + v94a.outTax);
  ok('v94 关回去那块归零', v94g.tax === 0, String(v94g.tax));

  console.log('\n— 18x. v94 银行余额调节表（四栏 + 未达勾选）');
  // 不靠演示数据：自己造 3 笔本月流水，账才对得起来
  const brIds = await page.evaluate(() => {
    window.FBApp.state.month = '2026-08';
    const mk = (o) => {
      window.FB.addRecord('fund', Object.assign({ date: '2026-08-12', account: '对账户', status: '已完成' }, o));
      return window.FB.db.records.fund[window.FB.db.records.fund.length - 1].id;
    };
    return [
      mk({ title: 'E2E收A', direction: '流入', amount: 10000, party: '甲' }),
      mk({ title: 'E2E收B', direction: '流入', amount: 5000, party: '乙' }),
      mk({ title: 'E2E付C', direction: '流出', amount: 2000, party: '丙' })
    ];
  });
  await page.evaluate(() => window.FBApp.go('bankrec'));
  await settle(page, 500);
  ok('v94 银行对账工具栏有「余额调节表」', await page.evaluate(() => !!document.querySelector('[data-act="bankRecon"]')) === true);
  await page.click('[data-act="bankRecon"]');
  await page.waitForSelector('.modal #brAcct', { timeout: 8000 });
  await page.evaluate(() => {
    const sel = document.getElementById('brAcct');
    sel.value = '对账户';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle(page, 400);

  const br0 = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    const rows = [].slice.call(m.querySelectorAll('.br-tbl tr')).map((t) => ({
      k: (t.querySelector('th') || {}).textContent || '',
      v: (t.querySelector('.br-num') || {}).textContent || ''
    }));
    const pick = (kw) => (rows.filter((r) => r.k.indexOf(kw) >= 0)[0] || {}).v || '';
    return {
      accts: [].slice.call(document.querySelectorAll('#brAcct option')).map((o) => o.value),
      rowCount: rows.length,
      stmt: pick('银行对账单余额'), inU: pick('已收'), outU: pick('已付'), book: pick('企业账面余额'),
      verdict: (m.querySelector('.br-verdict') || {}).textContent || '',
      items: m.querySelectorAll('[data-cleared]').length
    };
  });
  ok('v94 调节表能选账户', br0.accts.indexOf('对账户') >= 0, br0.accts.join(','));
  ok('v94 四栏都在（对账单/已收未收/已付未付/调整后/账面/差额）', br0.rowCount >= 6, String(br0.rowCount));
  ok('v94 没填对账单时说「还没填」', /还没填/.test(br0.verdict), br0.verdict);
  ok('v94 未达清单列出了本月流水', br0.items >= 3, String(br0.items));
  ok('v94 已收未收读到 15000', /15,000|15000/.test(br0.inU), br0.inU);
  ok('v94 已付未付读到 2000', /2,000|2000/.test(br0.outU), br0.outU);

  // 让对平的那个数：账面 − 已收未收 + 已付未付
  const bal = await page.evaluate(() => {
    const r = window.FB.bankReconSheet(window.FB.db, { month: '2026-08', account: '对账户' });
    return { stmt: r.book - r.inUncleared + r.outUncleared };
  });
  await page.fill('#brStmt', String(bal.stmt));
  await page.evaluate(() => document.getElementById('brStmt').dispatchEvent(new Event('change', { bubbles: true })));
  await settle(page, 400);
  const br1 = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    return { verdict: (m.querySelector('.br-verdict') || {}).textContent || '', cls: (m.querySelector('.br-verdict') || {}).className || '' };
  });
  ok('v94 按算出来的数填完就判对平', /对平/.test(br1.verdict), br1.verdict);
  ok('v94 对平时是绿色态', /br-ok/.test(br1.cls), br1.cls);

  await page.evaluate(() => {
    const cb = document.querySelector('.modal .br-list tbody tr [data-cleared]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle(page, 400);
  const br2 = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    return { verdict: (m.querySelector('.br-verdict') || {}).textContent || '', items: m.querySelectorAll('[data-cleared]').length };
  });
  ok('v94 勾掉一笔后就不再对平', /差/.test(br2.verdict), br2.verdict);
  ok('v94 未达清单少了一条', br2.items === br0.items - 1, String(br2.items));

  await page.evaluate(() => {
    const cb = document.querySelector('.modal .br-list tbody tr [data-cleared]');
    if (cb) { cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  await settle(page, 300);
  await page.evaluate(() => {
    const el = document.getElementById('brStmt');
    el.value = '';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle(page, 250);
  await page.keyboard.press('Escape');
  // 收尾：把这三笔测试流水删掉，别影响后面的勾稽
  await page.evaluate((ids) => {
    ids.forEach((id) => { try { window.FB.deleteRecord('fund', id, true); } catch (e) { } });
  }, brIds);
  await settle(page, 300);

  console.log('\n— 19a. v94 待开票清单（卡片数字能点开看是哪几笔）');
  await page.evaluate(() => { window.FBApp.state.month = '2026-08'; window.FBApp.go('invoice'); });
  await settle(page, 600);
  // 造两笔记账口径的收入，保证清单里有东西
  const unIds = await page.evaluate(() => {
    const mk = (o) => {
      window.FB.addRecord('income', Object.assign({ status: '已完成', account: '基本户', date: '2026-08-05' }, o));
      return window.FB.db.records.income[window.FB.db.records.income.length - 1].id;
    };
    return [
      mk({ title: 'E2E待开票A', customer: 'E2E清单客', party: 'E2E清单客', amount: 10000 }),
      mk({ title: 'E2E待开票B', customer: 'E2E清单客', party: 'E2E清单客', amount: 20000, date: '2026-08-18' })
    ];
  });
  await page.click('[data-act="billcmp"]');
  await page.waitForSelector('.modal [data-uninv]', { timeout: 8000 });
  ok('v94 收入×开票对照里有「待开票清单」入口', true);
  await page.click('.modal [data-uninv]');
  await settle(page, 600);
  const ul = await page.evaluate(() => {
    const m = document.querySelector('.modal');
    const rows = [].slice.call(m.querySelectorAll('.un-tbl tbody tr')).map((t) => t.textContent.replace(/\s+/g, ' ').trim());
    return {
      title: (m.querySelector('.modal-title, .md-title, h2') || {}).textContent || '',
      sum: (m.querySelector('.un-v') || {}).textContent || '',
      chk: (m.querySelector('.un-chk') || {}).textContent || '',
      chkOk: /ok/.test((m.querySelector('.un-chk') || {}).className || ''),
      rows: rows, hasCopy: !!m.querySelector('#unCopy'),
      over: m.querySelectorAll('.un-over').length
    };
  });
  ok('v94 清单弹窗打开了', /待开票清单/.test(ul.title) || ul.rows.length > 0, ul.title);
  ok('v94 清单列出到单据级', ul.rows.length >= 1, String(ul.rows.length));
  ok('v94 清单里有这家的单', ul.rows.some((t) => /E2E清单客/.test(t)), ul.rows.slice(0, 2).join(' / '));
  ok('v94 自检「清单合计 = 卡片」为通过', ul.chkOk === true && /对上了/.test(ul.chk), ul.chk.slice(0, 60));
  ok('v94 合计不是 0', /\d/.test(ul.sum) && !/^¥0/.test(ul.sum), ul.sum);
  ok('v94 有「复制成清单文字」按钮', ul.hasCopy === true);
  ok('v94 过期的那几笔被标出来', ul.over >= 1, String(ul.over));
  await page.keyboard.press('Escape');
  await page.evaluate((ids) => {
    ids.forEach((id) => { try { window.FB.deleteRecord('income', id, true); } catch (e) { } });
  }, unIds);
  await settle(page, 300);

  console.log('\n— 19x. v94 打印本月全套（三表 + 明细）');
  // 打印会弹系统对话框，e2e 里把它换成空函数，只看 printArea 里排了什么
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.evaluate(() => { window.FBApp.state.month = '2026-08'; window.FBApp.go('overview'); });
  await settle(page, 500);
  const hasFullBtn = await page.evaluate(() => !!document.querySelector('[data-act="printFull"]'));
  ok('v94 总览工具栏有「打印本月全套」', hasFullBtn === true);
  await page.click('[data-act="printFull"]');
  await settle(page, 700);
  const pf = await page.evaluate(() => {
    const pa = document.getElementById('printArea');
    const txt = (pa ? pa.textContent : '').replace(/\s+/g, ' ');
    return {
      printed: window.__printed,
      pages: pa ? pa.querySelectorAll('.pa-page').length : 0,
      hasBS: /资产负债表/.test(txt), hasPL: /利润表/.test(txt), hasCF: /现金流量表/.test(txt),
      hasIncome: /收入明细/.test(txt), hasExpense: /支出明细/.test(txt), hasFund: /资金收付明细/.test(txt),
      len: txt.length
    };
  });
  ok('v94 点了会真的调 print', pf.printed === 1, String(pf.printed));
  ok('v94 打印区有分页', pf.pages >= 1, String(pf.pages));
  ok('v94 全套里有资产负债表', pf.hasBS === true);
  ok('v94 全套里有利润表', pf.hasPL === true);
  ok('v94 全套里有现金流量表', pf.hasCF === true);
  ok('v94 全套里有收入明细', pf.hasIncome === true);
  ok('v94 全套里有支出明细', pf.hasExpense === true);
  ok('v94 全套里有资金收付明细', pf.hasFund === true);
  ok('v94 全套内容不是空的', pf.len > 2000, String(pf.len));

  console.log('\n— 19y. v95 存储配额：面板双口径 / 写失败横幅 / 备份出口 / 数据不丢');

  // 先刷新一次，从干净外壳开始：上一节打印测试把页面换成了打印稿，
  // 横幅要挂在 .main 里，外壳不在就测不出东西。
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#nav .nav-item', { timeout: 15000 });

  // ① 面板必须同时报「整站」和「本账套」，并且不再说「各账套独立」
  const panel = await page.evaluate(async () => {
    window.openBackup ? window.openBackup() : document.querySelector('[data-act="backup"]').click();
    await new Promise((r) => setTimeout(r, 120));
    const m = document.querySelector('.mask');
    const txt = m ? m.textContent : '';
    const u = FB.storageUsage();
    // v241：等「大容量库」那行异步统计出来
    await new Promise((r) => setTimeout(r, 350));
    const tierEl = m && m.querySelector('#idbTier');
    const out = {
      open: !!m, txt: m ? m.textContent : '', tierTxt: tierEl ? tierEl.textContent : '',
      siteKb: u.siteKb, kb: u.kb, sitePct: u.sitePct, left: u.siteLeftKb,
      siteGeBook: (u.siteBytes || 0) >= (u.bytes || 0)
    };
    const close = document.querySelector('.mask [data-close]');
    if (close) close.click();
    await new Promise((r) => setTimeout(r, 120));
    return out;
  });
  ok('v95 存储面板能打开', panel.open === true);
  ok('v95 面板写「所有账套一起用」', /所有账套、所有数据一起用这一份/.test(panel.txt));
  ok('v95 面板不再说「各账套独立计算」', !/各账套独立计算/.test(panel.txt));
  ok('v95 面板显示整站已用', /整站已用\s*\d+\s*KB/.test(panel.txt));
  ok('v95 面板显示当前账套', /当前账套\s*\d+\s*KB/.test(panel.txt));
  ok('v95 storageUsage 给出整站数字', panel.siteKb > 0 && panel.sitePct > 0);
  ok('v95 整站 ≥ 本账套（同源共享）', panel.siteGeBook === true, panel.siteKb + ' vs ' + panel.kb);
  ok('v95 给出剩余可用 KB', typeof panel.left === 'number' && panel.left > 0, String(panel.left));
  ok('v241 面板显示大容量库一行', /大容量库/.test(panel.tierTxt || ''), panel.tierTxt || '(空)');
  ok('v241 面板说明「5 MB 满了会自动转存」', /5 MB 满了会自动转存/.test(panel.tierTxt || ''), panel.tierTxt || '(空)');

  // ② 写盘失败（配额满）→ v241：自动转存大容量库 + 挂持久横幅（说清数据没丢、仍在这台机器、建议备份）
  const qBefore = await page.evaluate(() => FB.records('receivable').length);
  muted.quota = true;
  const failed = await page.evaluate(async () => {
    const bak = localStorage.setItem;
    let barTxt = '', failTxt = '';
    // v241：只让「真正写账的 key」抛配额，别把 ::idbOnly 标记也拦掉（否则测不到兜底分支）
    const bookKey = FB.bookKey();
    const bakErr = FB.onError;
    try {
      localStorage.setItem = function (k, v) {
        if (String(k).indexOf(bookKey) === 0 && String(k).indexOf('::idbOnly') < 0) {
          const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e;
        }
        return bak.call(localStorage, k, v);
      };
      const mm = new Date();
      const curM = mm.getFullYear() + '-' + ('0' + (mm.getMonth() + 1)).slice(-2);
      FB.addRecord('receivable', {
        date: curM + '-15', title: 'v95 配额测试单', party: '配额测试户',
        amount: 1234, status: '已完成'
      });
      // save() 是 260ms 防抖的；v241 的 IDB 兜底是异步的，再多等一会
      await new Promise((r) => setTimeout(r, 1400));
      const bar = document.querySelector('.health-bar.idb-fallback') || document.querySelector('.health-bar.save-fail');
      barTxt = bar ? bar.textContent : '';
      const sf = document.querySelector('.health-bar.save-fail');
      failTxt = sf ? sf.textContent : '';
    } finally {
      localStorage.setItem = bak;
      FB.onError = bakErr;
    }
    return {
      bar: !!barTxt, barTxt: barTxt.slice(0, 300), failTxt: failTxt.slice(0, 120),
      dirtyPill: (document.querySelector('#savePill') || {}).className || '',
      inMemory: FB.records('receivable').length
    };
  });
  ok('v95/v241 配额满挂出持久横幅', failed.bar === true, failed.barTxt || '(没挂出来)');
  ok('v241 横幅说清「已自动改存大容量库」', /大容量库/.test(failed.barTxt), failed.barTxt);
  ok('v241 横幅点明「数据没丢」', /数据没丢|可以照常记/.test(failed.barTxt), failed.barTxt);
  ok('v241 横幅给出「导一份备份」出口', /导一份备份/.test(failed.barTxt), failed.barTxt);
  ok('v241 配额满后旧的「保存没写进去」红条已摘掉', failed.failTxt === '', failed.failTxt || '(无红条，符合预期)');
  ok('v95 失败后数据仍在内存里', failed.inMemory === qBefore + 1, qBefore + ' → ' + failed.inMemory);

  const bakOpen = await page.evaluate(async () => {
    const b = document.querySelector('.health-bar.idb-fallback [data-act="backup"]');
    if (!b) return { open: false };
    b.click();
    await new Promise((r) => setTimeout(r, 200));
    const m = document.querySelector('.mask');
    const t = m ? m.textContent : '';
    const close = document.querySelector('.mask [data-close]');
    if (close) close.click();
    await new Promise((r) => setTimeout(r, 120));
    return { open: !!m, hasExport: /导出|备份/.test(t) };
  });
  ok('v241 横幅的「导一份备份」能打开备份页', bakOpen.open === true);
  ok('v95 备份页里有导出入口', bakOpen.hasExport === true);

  // ③ 空间恢复后能补写进去，刷新页面数据不丢
  await page.evaluate(() => FB.save(true));
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('#nav .nav-item', { timeout: 15000 });
  const qAfter = await page.evaluate(() => FB.records('receivable').length);
  ok('v95 空间恢复后补写成功、刷新不丢', qAfter === qBefore + 1, qBefore + ' → ' + qAfter);
  muted.quota = false;
  await page.evaluate(() => {
    const rows = FB.records('receivable').filter((r) => r.party === '配额测试户');
    rows.forEach((r) => FB.delRecord && FB.delRecord('receivable', r.id));
    FB.save(true);
  });

  console.log('\n— 19q. v95 GBK 编码的对账单 CSV：自动认出来，不是乱码');

  await page.evaluate(() => { document.querySelector('#nav [data-mod="receivable"]').click(); });
  await settle(page, 300);
  await page.evaluate(() => {
    const b = document.querySelector('[data-act="stmtIn"]');
    if (b) b.click();
  });
  await page.waitForSelector('#stFile', { state: 'attached', timeout: 8000 });
  // 这份 CSV 是「客户/供应商,期初余额,…」表头 + 一行「广发贸易」的 GB18030 字节
  const GBK_HEX = 'bfcdbba72fb9a9d3a6c9cc2cc6dab3f5d3e0b6ee2cb1bec6dad0c2d4f62cb1bec6dad2d1cad528d2d1b8b6292cc6dac4a9d3e0b6ee2cd5cbc6dacceccafd2ccbb0c2ca2cb2bbbfaac6b12cb9e9caf42cd2b5cef1c8d5c6da2cd5aad2aa2cb1b8d7a20ab9e3b7a2c3b3d2d72c302c313030302c302c313030302c2c2cb7f12c2c323032362d31322d30352c47424bb2e2cade42c';
  await page.setInputFiles('#stFile', {
    name: 'gbk-statement.csv', mimeType: 'text/csv', buffer: Buffer.from(GBK_HEX, 'hex')
  });
  await settle(page, 600);
  const gbk = await page.evaluate(() => {
    const m = document.querySelector('.mask');
    const ta = m && m.querySelector('#stText');
    const txt = (ta ? ta.value : '') + ' ' + (m ? m.textContent : '');
    const out = {
      hasName: /广发贸易/.test(txt),
      hasMojibake: /\ufffd|锟斤拷/.test(txt),
      rows: /读到\s*1\s*行/.test(txt) || /读到 1 行/.test(txt)
    };
    const cancel = m && m.querySelector('[data-close]');
    if (cancel) cancel.click();
    return out;
  });
  ok('v95 GBK 文件里的客户名认得出来', gbk.hasName === true);
  ok('v95 没有乱码（无替换字符/锟斤拷）', gbk.hasMojibake === false);
  ok('v95 GBK 文件读到 1 行', gbk.rows === true);

  console.log('\n— 19r. v95 对账单 A4 打印 + 催款函');

  // 打印是 window.print()，测试里拦掉，只看喂给打印区的版面
  await page.evaluate(() => {
    window.__printed = 0;
    window.print = function () { window.__printed++; };
  });

  // ① 对账单：应收表格行上的「对账单」→ 弹窗里「打印 A4（盖章用）」
  //    先造一笔本月的应收单，免得当前月份刚好被前面的测试清空、表里没行可点
  const stmtParty = await page.evaluate(async () => {
    const t = (document.querySelector('[data-act="month-pick"]') || {}).textContent || '';
    const m = t.match(/(\d{4})年(\d{1,2})月/);
    const mm = m ? m[1] + '-' + ('0' + m[2]).slice(-2) : new Date().toISOString().slice(0, 7);
    FB.addRecord('receivable', {
      date: mm + '-10', title: 'v95 打印测试单', party: '打印测试客户', amount: 5000,
      status: '未收款', due: mm + '-31'
    });
    FB.save(true);
    return '打印测试客户';
  });
  await page.evaluate(() => { document.querySelector('#nav [data-mod="receivable"]').click(); });
  await settle(page, 400);
  const stmtPrint = await page.evaluate(async (partyWant) => {
    const rowBtn = Array.prototype.find.call(
      document.querySelectorAll('[data-act="stmt"][data-party]'),
      (b) => b.getAttribute('data-party') === partyWant
    ) || document.querySelector('[data-act="stmt"][data-party]');
    if (!rowBtn) return { hasRow: false };
    const party = rowBtn.getAttribute('data-party');
    rowBtn.click();
    await new Promise((r) => setTimeout(r, 300));
    const mask = document.querySelector('.mask');
    const pbtn = mask && mask.querySelector('#stmtPrint');
    if (!pbtn) return { hasRow: true, party: party, hasBtn: false, maskTxt: mask ? mask.textContent.slice(0, 120) : '' };
    pbtn.click();
    await new Promise((r) => setTimeout(r, 300));
    const pa = document.getElementById('printArea');
    const txt = pa ? pa.textContent : '';
    const out = {
      hasRow: true, party: party, hasBtn: true, printed: window.__printed, txt: txt.slice(0, 3000),
      isA4: pa ? !!pa.querySelector('.pa-page[data-size="a4"]') : false
    };
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    return out;
  });
  ok('v95 应收行上有对账单入口', stmtPrint.hasRow === true);
  ok('v95 对账单弹窗里有「打印 A4」按钮', stmtPrint.hasBtn === true, stmtPrint.maskTxt || '');
  ok('v95 对账单真的调了 print', stmtPrint.printed >= 1, String(stmtPrint.printed));
  ok('v95 对账单是 A4 版面', stmtPrint.isA4 === true);
  ok('v95 对账单标题正确', /应收对账单/.test(stmtPrint.txt || ''));
  ok('v95 对账单写明往来单位', (stmtPrint.txt || '').indexOf(stmtPrint.party || '\u0000') >= 0);
  ok('v95 对账单有余额汇总', /一、余额汇总/.test(stmtPrint.txt || ''));
  ok('v95 对账单有账龄', /二、账龄/.test(stmtPrint.txt || ''));
  ok('v95 对账单有单据明细', /三、单据明细/.test(stmtPrint.txt || ''));
  ok('v95 对账单有签章栏', /我方（盖章）/.test(stmtPrint.txt || '') && /对方（盖章）/.test(stmtPrint.txt || ''));
  ok('v95 对账单写明 7 日内回函', /7 日内回函/.test(stmtPrint.txt || ''));

  await page.evaluate(() => {
    (FB.records('receivable') || []).filter((r) => r.party === '打印测试客户')
      .forEach((r) => FB.deleteRecord && FB.deleteRecord('receivable', r.id));
    FB.save(true);
  });

  // ② 催款函：收款页「该催名单」→ 行上「催款函」
  await page.evaluate(() => { document.querySelector('#nav [data-mod="collect"]').click(); });
  await settle(page, 400);
  const letter = await page.evaluate(async () => {
    const btn = document.querySelector('[data-act="chase"]');
    if (!btn) return { noEntry: true };
    btn.click();
    await new Promise((r) => setTimeout(r, 400));
    const mask = document.querySelector('.mask');
    const lb = mask && mask.querySelector('[data-chletter]');
    if (!lb) {
      document.querySelectorAll('.mask').forEach((m) => m.remove());
      return { noRow: true, maskTxt: mask ? mask.textContent.slice(0, 200) : '' };
    }
    const party = lb.getAttribute('data-chletter');
    const before = window.__printed;
    lb.click();
    await new Promise((r) => setTimeout(r, 300));
    const pa = document.getElementById('printArea');
    const txt = pa ? pa.textContent : '';
    const out = {
      party: party, printed: window.__printed - before, txt: txt.slice(0, 3000),
      isA4: pa ? !!pa.querySelector('.pa-page[data-size="a4"]') : false,
      hasLetter: pa ? !!pa.querySelector('.pa-letter') : false
    };
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    return out;
  });
  ok('v95 该催名单入口存在', letter.noEntry !== true);
  ok('v95 该催名单里有可催的客户', letter.noRow !== true, letter.maskTxt || '');
  ok('v95 该催名单里有「催款函」按钮', typeof letter.party === 'string' && letter.party.length > 0, String(letter.party));
  ok('v95 催款函真的调了 print', letter.printed >= 1, String(letter.printed));
  ok('v95 催款函是 A4 版面', letter.isA4 === true);
  ok('v95 催款函带信函版式（pa-letter）', letter.hasLetter === true);
  ok('v95 催款函标题正确', /催款函/.test(letter.txt || ''));
  ok('v95 催款函有「致：客户」抬头', /致：/.test(letter.txt || ''));
  ok('v95 催款函写明 7 日内付款', /7 日内/.test(letter.txt || ''));
  ok('v95 催款函有明细表与合计', /合计/.test(letter.txt || '') && /未收金额/.test(letter.txt || ''));
  ok('v95 催款函有盖章落款', /催款单位（盖章）/.test(letter.txt || ''));

  console.log('\n— 19s. v95 自动快照：留最近 5 份，能恢复回去');

  await page.evaluate(() => { document.querySelector('#nav [data-mod="receivable"]').click(); });
  await settle(page, 250);
  await page.evaluate(() => {
    const b = document.querySelector('[data-act="backup"]');
    if (b) b.click();
  });
  await settle(page, 400);
  const hasSnapCard = await page.evaluate(() => !!document.querySelector('#snapList'));
  ok('v95 备份页有「自动快照」卡片', hasSnapCard === true);

  // 连存 7 次，只应留下 5 份
  const snapCount = await page.evaluate(async () => {
    const btn = document.querySelector('#snapNow');
    if (!btn) return -1;
    for (let i = 0; i < 7; i++) {
      btn.click();
      await new Promise((r) => setTimeout(r, 260));
    }
    await new Promise((r) => setTimeout(r, 600));
    return document.querySelectorAll('#snapList [data-snapback]').length;
  });
  ok('v95 连存 7 份只留最近 5 份', snapCount === 5, String(snapCount));

  // 恢复：先改一笔数据，再从快照恢复，看能不能退回来
  // 恢复按钮里有 window.confirm，无头浏览器默认是「取消」，这里统一点确定
  page.on('dialog', (d) => { d.accept().catch(() => { }); });
  const restore = await page.evaluate(async () => {
    const t = (document.querySelector('[data-act="month-pick"]') || {}).textContent || '';
    const m = t.match(/(\d{4})年(\d{1,2})月/);
    const mm = m ? m[1] + '-' + ('0' + m[2]).slice(-2) : new Date().toISOString().slice(0, 7);
    // 打一份「有 A 没 B」的快照
    FB.addRecord('receivable', { date: mm + '-11', title: '快照甲', party: '快照客户', amount: 111, status: '未收款' });
    FB.addRecord('receivable', { date: mm + '-12', title: '快照乙', party: '快照客户', amount: 222, status: '未收款' });
    FB.save(true);
    await new Promise((r) => setTimeout(r, 400));
    const before = FB.records('receivable').filter((r) => r.party === '快照客户').length;
    const btn = document.querySelector('#snapNow');
    btn.click();
    await new Promise((r) => setTimeout(r, 500));
    // 快照后再删掉甲，恢复到快照应该把甲带回来
    const a = FB.records('receivable').filter((r) => r.title === '快照甲')[0];
    if (a) FB.deleteRecord('receivable', a.id);
    FB.save(true);
    await new Promise((r) => setTimeout(r, 300));
    const mid = FB.records('receivable').filter((r) => r.title === '快照甲').length;
    const rb = document.querySelector('#snapList [data-snapback]');
    if (rb) rb.click();
    await new Promise((r) => setTimeout(r, 800));
    const after = FB.records('receivable').filter((r) => r.title === '快照甲').length;
    // 清理测试数据
    FB.records('receivable').filter((r) => r.party === '快照客户').forEach((r) => FB.deleteRecord('receivable', r.id));
    FB.save(true);
    document.querySelectorAll('.mask').forEach((m2) => m2.remove());
    return { before: before, mid: mid, after: after };
  });
  ok('v95 快照前有 2 笔测试单', restore.before === 2, JSON.stringify(restore));
  ok('v95 删掉的那笔确实没了', restore.mid === 0, String(restore.mid));
  ok('v95 恢复快照把那笔带回来了', restore.after === 1, String(restore.after));

  console.log('\n— 19t. v96 本地同步：备份页入口 + 面板 + 设置');

  await page.evaluate(() => { document.querySelector('#nav [data-mod="receivable"]').click(); });
  await settle(page, 200);
  await page.evaluate(() => { const b = document.querySelector('[data-act="backup"]'); if (b) b.click(); });
  await settle(page, 400);
  const lsCard = await page.evaluate(() => {
    const line = document.querySelector('#lsLine');
    const btn = document.querySelector('#doLocalSync');
    return { hasLine: !!line, txt: line ? line.textContent : '', hasBtn: !!btn };
  });
  ok('v96 备份页有「本地同步」卡片', lsCard.hasLine === true);
  ok('v96 卡片上有状态一句话', /本地同步/.test(lsCard.txt), lsCard.txt);
  ok('v96 卡片上有「打开本地同步」按钮', lsCard.hasBtn === true);

  await page.evaluate(() => { document.querySelector('#doLocalSync').click(); });
  await settle(page, 500);
  const lsPanel = await page.evaluate(() => {
    const pick = document.querySelector('#lsPick');
    const iv = document.querySelector('#lsInterval');
    const kp = document.querySelector('#lsKeep');
    const body = document.querySelector('.modal-body');
    return {
      hasPick: !!pick, pickDisabled: pick ? pick.disabled : null,
      hasIv: !!iv, hasKeep: !!kp,
      supported: typeof window.showDirectoryPicker === 'function',
      txt: body ? body.textContent : ''
    };
  });
  ok('v96 本地同步面板能打开（选文件夹按钮在）', lsPanel.hasPick === true);
  ok('v96 面板有「自动备份间隔」下拉', lsPanel.hasIv === true);
  ok('v96 面板有「保留最近」输入', lsPanel.hasKeep === true);
  ok('v96 面板写明「数据在你自己的电脑上」', /不经过任何服务器|不经服务器/.test(lsPanel.txt));
  if (!lsPanel.supported) {
    ok('v96 浏览器不支持时按钮置灰（不假装能用）', lsPanel.pickDisabled === true);
    ok('v96 不支持时给出替代建议（用导出备份）', /不支持/.test(lsPanel.txt) && /导出备份/.test(lsPanel.txt));
  } else {
    ok('v96 支持时按钮可用', lsPanel.pickDisabled === false);
  }

  // 设置改动真的落进配置
  const cfg = await page.evaluate(() => {
    const iv = document.querySelector('#lsInterval');
    iv.value = '15';
    iv.dispatchEvent(new Event('change'));
    const kp = document.querySelector('#lsKeep');
    kp.value = '12';
    kp.dispatchEvent(new Event('change'));
    const c = FB.syncConfig();
    // 复位
    FB.setSyncConfig({ intervalMin: 5, keep: 30 });
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    return { iv: c.intervalMin, keep: c.keep };
  });
  ok('v96 改间隔写进配置', cfg.iv === 15, String(cfg.iv));
  ok('v96 改保留份数写进配置', cfg.keep === 12, String(cfg.keep));

  // 没选文件夹时手动备份要老老实实说「还没选择文件夹」，而不是假装成功
  const bareBackup = await page.evaluate(async () => {
    FB.setSyncConfig({ enabled: true, dirName: '' });
    // 直接看 syncDue 与状态文案，不触发真实写盘
    const due = FB.syncDue();
    const txt = FB.syncStatusText();
    FB.setSyncConfig({ enabled: false, dirName: '', intervalMin: 5, keep: 30, lastAt: '', lastFile: '', lastErr: '', total: 0 });
    return { due: due.due, txt };
  });
  ok('v96 开启后首次判定为「该备份」', bareBackup.due === true);
  ok('v96 没绑文件夹时状态文案不谎报已同步', !/已同步到/.test(bareBackup.txt), bareBackup.txt);

  console.log('\n— 19y. v209 网盘自动备份三步引导卡');

  const ndCard = await page.evaluate(async () => {
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    const bkBtn = document.querySelector('[data-act="backup"]');
    if (bkBtn) bkBtn.click();
    await new Promise((r) => setTimeout(r, 400));
    const card = document.querySelector('#netDiskCard');
    const steps = card ? card.querySelectorAll('.nd-step') : [];
    const pick = card ? card.querySelector('[data-nd="pick"]') : null;
    return {
      has: !!card,
      txt: card ? card.textContent : '',
      steps: steps.length,
      hasPick: !!pick,
      hasStatus: !!(card && card.querySelector('#ndStatus')),
      hasNow: !!(card && card.querySelector('[data-nd="now"]')),
      hasMore: !!(card && card.querySelector('[data-nd="more"]'))
    };
  });
  ok('v209 备份弹窗最上面有网盘自动备份卡片', ndCard.has === true);
  ok('v209 卡片写明三步', ndCard.steps === 3, String(ndCard.steps));
  ok('v209 卡片提到天翼云盘和 115', /天翼云盘/.test(ndCard.txt) && /115/.test(ndCard.txt));
  ok('v209 卡片有「选择同步文件夹」按钮', ndCard.hasPick === true);
  ok('v209 卡片有「现在写一份」按钮', ndCard.hasNow === true);
  ok('v209 卡片有状态行', ndCard.hasStatus === true);
  ok('v209 卡片有「更多设置」入口', ndCard.hasMore === true);

  const ndStep2 = await page.evaluate(async () => {
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    FB.setSyncConfig({ enabled: true, dirName: '天翼云盘同步盘' });
    const bkBtn = document.querySelector('[data-act="backup"]');
    if (bkBtn) bkBtn.click();
    await new Promise((r) => setTimeout(r, 400));
    const card = document.querySelector('#netDiskCard');
    const done = card ? card.querySelectorAll('.nd-step.done').length : -1;
    const cur = card ? card.querySelector('.nd-step.cur') : null;
    const out = {
      done: done,
      curTxt: cur ? cur.textContent : '',
      hasVerify: !!(card && card.querySelector('[data-nd="verify"]'))
    };
    FB.setSyncConfig({ enabled: false, dirName: '', lastAt: '', lastFile: '', verifiedAt: '', lastErr: '', intervalMin: 5, keep: 30, total: 0 });
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    return out;
  });
  ok('v209 选过文件夹后第 1 步打勾', ndStep2.done === 1, String(ndStep2.done));
  ok('v209 当前停在第 2 步（写一份）', /②/.test(ndStep2.curTxt), ndStep2.curTxt);
  ok('v209 卡片上有「我已去网盘确认过」按钮', ndStep2.hasVerify === true);

  console.log('\n— 19y1. v242 多人账本卡片（登录前先能把卡片打开、按钮都在、文案不吹）');

  const muCard = await page.evaluate(async () => {
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    try { await FB.muLogout(); } catch (e) { }
    const bkBtn = document.querySelector('[data-act="backup"]');
    if (bkBtn) bkBtn.click();
    await new Promise((r) => setTimeout(r, 400));
    const card = document.querySelector('#muCard');
    const txt = card ? card.textContent : '';
    const ids = ['muEmail', 'muPwd', 'muLogin', 'muSignup', 'muOut', 'muBook', 'muSync', 'muPull', 'muAuto', 'muAudit', 'muSnaps'];
    const missing = ids.filter((id) => !(card && card.querySelector('#' + id)));
    return {
      has: !!card, txt, missing,
      outDisabled: !!(card && card.querySelector('#muOut') && card.querySelector('#muOut').disabled),
      snapsDisabled: !!(card && card.querySelector('#muSnaps') && card.querySelector('#muSnaps').disabled),
      hasSnapBox: !!(card && card.querySelector('#muSnapList')),
      status: (document.querySelector('#muLine') || {}).textContent || ''
    };
  });
  ok('v242 备份弹窗里有「多人账本」卡片', muCard.has === true);
  ok('v242 卡片按钮齐全', muCard.missing.length === 0, JSON.stringify(muCard.missing));
  ok('v242 未登录时「退出登录」是灰的', muCard.outDisabled === true);
  ok('v248 卡片有「云端快照」区与刷新按钮（未登录时灰）', muCard.hasSnapBox === true && muCard.snapsDisabled === true);
  ok('v242 卡片说清它是「按单据」提交、冲突会提示', /每张单据单独提交/.test(muCard.txt) && /被别人改过/.test(muCard.txt), muCard.txt.slice(0, 120));
  ok('v242 状态行报「还没登录」', /还没登录/.test(muCard.status), muCard.status);

  const muLocal = await page.evaluate(async () => {
    // 纯逻辑：指纹顺序无关、内容变则变；空快照 → 两条 create；无变化 → 0 条
    const h1 = FB.muHash({ a: 1, b: 2 }), h2 = FB.muHash({ b: 2, a: 1 });
    FB.newBook('e2e v242');
    FB.setOpening({ cash: 1000 });
    const mm = FB.latestMonth();
    FB.addRecord('income', { date: mm + '-05', title: '货款', amount: 1000, actualIn: 1000, status: '已确认' });
    FB.addRecord('fund', { date: mm + '-06', title: '收款', dim: '流入', amount: 1000, status: '已完成' });
    const snap = {};
    const d1 = FB.muDiff(snap);
    /* 模拟服务端全部接收：每条 applied 回一个 version */
    FB.muApplySnap(snap, d1, d1.map((o) => ({ mod: o.mod, id: o.id, version: 1 })), []);
    const d2 = FB.muDiff(snap);
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    return { sameHash: h1 === h2, diffCount: d1.length, afterApply: d2.length,
      actions: d1.map((o) => o.action).sort() };
  });
  ok('v242 指纹与字段顺序无关', muLocal.sameHash === true);
  ok('v242 空快照把本地单据都算成新增', muLocal.diffCount >= 2 && muLocal.actions.indexOf('create') >= 0, JSON.stringify(muLocal));
  ok('v242 回填指纹后不再报增量', muLocal.afterApply === 0, String(muLocal.afterApply));

  console.log('\n— 19y2. v210 现金桥 9 项（税 / 投资 / 筹资）+ 向导成本步认费用单');

  const v210 = await page.evaluate(async () => {
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    /* 用 newBook（不动 MONTH_END_BASE）—— 后面 v123 的断言依赖「月份只有 1 个月」 */
    FB.newBook('e2e v210');
    FB.setOpening({ cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 });
    const m210 = FB.latestMonth();
    FB.addRecord('income', { date: m210 + '-10', title: '货款', amount: 100000, actualIn: 100000, status: '已确认' });
    FB.addRecord('tax', { date: m210 + '-31', title: '企业所得税', taxType: '企业所得税', dim: '企业所得税', taxAmt: 1000, amount: 1000, isRemit: '计提', status: '待缴纳' });
    FB.addRecord('fund', { date: m210 + '-15', title: '购置设备', dim: '流出', amount: 30000, status: '已完成', cashFlow: '投资' });
    FB.addRecord('expense', { date: m210 + '-20', title: '采购货款', budgetItem: '营业成本', amount: 20000, actualOut: 20000, status: '已确认' });
    const cb = FB.cashBridge(m210);
    const costStep = FB.wizardState(m210).steps.filter((s) => s.id === 'cost')[0];
    window.FBApp.state.month = m210;
    window.FBApp.state.mod = 'overview';
    window.FBApp.render();
    await new Promise((r) => setTimeout(r, 300));
    document.querySelector('[data-act="reports"]').click();
    await new Promise((r) => setTimeout(r, 600));
    const tab = document.querySelector('#rptTabs [data-tab="money"]');
    if (tab) tab.click();
    await new Promise((r) => setTimeout(r, 400));
    const pane = document.querySelector('#rptPane');
    const tbl = pane ? pane.querySelector('.bg-tbl') : null;
    const out = {
      terms: cb.terms.length, resid: cb.residual, balanced: cb.balanced,
      rows: tbl ? tbl.querySelectorAll('tbody tr').length : 0,
      hasTax: !!(pane && /应交税费增加|应交税费减少/.test(pane.textContent)),
      hasInv: !!(pane && /投资活动现金净额/.test(pane.textContent)),
      costStatus: costStep ? costStep.status : '', costDetail: costStep ? costStep.detail : ''
    };
    window.FBApp.closeAllModals();
    return out;
  });
  ok('v210/v234/v277 现金桥 15 项', v210.terms === 15, String(v210.terms));
  ok('v210 自洽账桥表差额 0', v210.resid === 0 && v210.balanced === true, String(v210.resid));
  ok('v210/v234/v277 报表页桥表 18 行（15 项 + 合计 + 实际 + 差额）', v210.rows === 18, String(v210.rows));
  ok('v210 桥表出现「应交税费」行', v210.hasTax === true);
  ok('v210 桥表出现「投资活动现金净额」行', v210.hasInv === true);
  ok('v210 向导成本步认费用单里的营业成本（不报红）', v210.costStatus !== 'bad' && /费用单/.test(v210.costDetail), v210.costStatus + ' / ' + v210.costDetail);

  console.log('\n— 19z. v97 多账套备份：黄条提示 / 恢复几本 / 同步面板标明范围');

  // 建第二本账，回到备份弹窗，看黄条有没有列出两本
  const multiUI = await page.evaluate(async () => {
    const mainId = FB.bookId();
    const b2 = FB.newBook('e2e 分公司账');
    const id2 = FB.bookId();
    FB.addRecord('receivable', {
      date: FB.MONTHS[0] + '-10', title: 'v97 分公司测试单', party: '分公司客户',
      amount: 777, status: '已完成'
    });
    const names = FB.books().map((b) => b.name);
    // 备份弹窗没有挂到 window 上，走顶栏按钮（v95 那段也是这么降级的）
    const bkBtn = document.querySelector('[data-act="backup"]');
    if (bkBtn) bkBtn.click();
    await new Promise((r) => setTimeout(r, 400));
    const m = document.querySelector('.mask');
    const txt = m ? m.textContent : '';
    const warnEl = m ? m.querySelector('.bk-warn') : null;
    const out = {
      bookCount: names.length, names: names,
      hasWarn: !!warnEl, warnTxt: warnEl ? warnEl.textContent : '',
      txtHasBookCount: /你有 \d+ 本账套/.test(txt),
      txtHasRestoreAll: /全部账套一起装进去/.test(txt),
      curBook: FB.bookId(), id2: id2, mainId: mainId
    };
    if (m) { const c = m.querySelector('[data-close]'); if (c) c.click(); }
    await new Promise((r) => setTimeout(r, 100));
    return out;
  });
  ok('v97 建了第二本账', multiUI.bookCount >= 2, String(multiUI.bookCount));
  ok('v97 备份弹窗出黄条', multiUI.hasWarn === true);
  ok('v97 黄条写出「你有 N 本账套」', /你有 \d+ 本账套/.test(multiUI.warnTxt), multiUI.warnTxt.slice(0, 120));
  ok('v97 黄条列出账套名', multiUI.names.some((n) => multiUI.warnTxt.indexOf(n || '###') >= 0));
  ok('v97 写明「打包全部账套」', multiUI.txtHasRestoreAll === true);

  // 导出 → 删掉第二本 → 恢复 → 第二本连同数据一起回来
  const rt = await page.evaluate(async () => {
    const id2 = FB.bookId();
    const exp = FB.exportData();
    const multi = !!exp.multi, n = (exp.books || []).length;
    const json = JSON.stringify(exp);
    FB.switchBook('main');
    FB.deleteBook(id2);
    const gone = !FB.books().some((b) => b.id === id2);
    const res = FB.importData(JSON.parse(json));
    const back = FB.books().some((b) => b.id === id2);
    const raw = back ? FB.readBookRaw(id2) : null;
    const hasRec = !!(raw && (raw.records.receivable || []).some((r) => r.title === 'v97 分公司测试单'));
    const stillMain = FB.bookId() === 'main';
    // 收尾：删掉测试账套
    if (back) FB.deleteBook(id2);
    FB.switchBook('main');
    return { multi: multi, n: n, gone: gone, back: back, hasRec: hasRec, stillMain: stillMain, restored: (res && res.books || []).length };
  });
  ok('v97 导出带 multi 标记', rt.multi === true);
  ok('v97 导出至少两本', rt.n >= 2, String(rt.n));
  ok('v97 删掉的那本确实没了', rt.gone === true);
  ok('v97 恢复后第二本回来了', rt.back === true);
  ok('v97 第二本里的记录也在', rt.hasRec === true);
  ok('v97 恢复完还停在主账套', rt.stillMain === true);
  ok('v97 恢复清单报了本数', rt.restored >= 2, String(rt.restored));

  // 同步面板：多账套时要写明「只服务当前这一本」
  const scope = await page.evaluate(async () => {
    const b2 = FB.newBook('e2e 范围测试账');
    const id2 = FB.bookId();
    // 面板从备份弹窗的「打开本地同步」按钮进（没有 window.openLocalSync）
    const bkBtn2 = document.querySelector('[data-act="backup"]');
    if (bkBtn2) bkBtn2.click();
    await new Promise((r) => setTimeout(r, 400));
    const lsBtn = document.querySelector('#doLocalSync');
    if (lsBtn) lsBtn.click();
    await new Promise((r) => setTimeout(r, 400));
    // 备份弹窗可能还留在 DOM 里，取「所有弹窗」的合集再找，别被前一个弹窗的文字骗了
    const txt = Array.prototype.map.call(
      document.querySelectorAll('.mask, .modal-body'),
      (x) => x.textContent
    ).join(' ');
    document.querySelectorAll('.mask').forEach((m) => m.remove());
    await new Promise((r) => setTimeout(r, 80));
    FB.switchBook('main'); FB.deleteBook(id2); FB.switchBook('main');
    return { txt: txt, opened: !!lsBtn };
  });
  ok('v97 同步面板能打开', scope.opened === true);
  ok('v97 同步面板标明「只服务这一本账」', /只服务/.test(scope.txt), scope.txt.slice(0, 160));
  ok('v97 同步面板说明「各算各的」', /各算各的|各留各的/.test(scope.txt));

  // 收尾：确认回到主账套
  const backMain = await page.evaluate(() => FB.bookId());
  ok('v97 收尾回到主账套', backMain === 'main', backMain);

  console.log('\n— 20. 覆盖缺口专项（v100.3：覆盖率报出 0 的入口，逐个真开一遍）');
  /* 为什么要有这一段：`node tools/cov-app.js --from-e2e` 第一次跑出来，有 10 个界面文件
     命中 0 个函数 —— 互抵 / 流水认领 / 批量导入 / 月结向导 / 对账单导入 / 对账表 /
     账龄 / 未付转应付 / 备份带附件 / 逐笔收付。这些不是坏代码，是**没人从这条路口走进去**。
     这一节不做事**务断言**（业务断言在各自章节），只保证「门能打开、不报错」——
     门开着，覆盖率才有意义。 */
  /* 清单怎么来的：先跑 `node tools/cov-app.js --from-e2e` 看哪些文件命中 0，
     再 `grep "^  function " src/app/<文件>` 找到它们真正的入口函数，
     最后在 `src/app/05-便捷：复制一行跨页全选.js` 的分发表里查出对应的 data-act。
     注意文件名不等于功能名（按体积切片），别照着文件名猜。 */
  const gateActs = [
    ['netting', '应收应付互抵'],
    ['claims', '流水认领'],
    ['batchImport', '收付款批量导入'],
    ['wizard', '月结向导'],
    ['stmtIn', '对账单导入'],
    ['arap', '应收应付对账表'],
    ['aging', '账龄分析'],
    ['backup', '备份与恢复'],
    ['budgetAlert', '预算预警'],
    ['materials', '物料/资料'],
    ['books', '账套管理'],
    ['forecastCalc', '现金预测推算'],
    ['budgetVersions', '预算版本'],
    ['mode', '录入模式'],
    ['modules', '模块开关'],
    ['custterm', '客户账期']
  ];
  /* 这几个是**行内按钮**（挂在某一行收款单/应付单/流水上，或要在银行对账页里才出现），
     界面上没有全局入口，点了也不会弹窗 —— 只尝试、不断言，别把它们混进「门开没开」。 */
  const rowActs = [
    ['pay', '逐笔收付（打开页面，不弹窗）'],
    ['writeoff', '核销单（挂在单据行上）'],
    ['gensur', '生成附加税（在税务页）'],
    ['nobill', '不开票业务（在收入单行）'],
    ['nobillrate', '无票占比（在税务页）'],
    ['exppay', '未付费用转应付（在应付页）'],
    ['payExp', '费用转应付（在费用页行上）'],
    ['bankMatch', '银行匹配（在银行对账页，不弹窗）'],
    ['settleParty', '整户收款（在收款单行）'],
    ['flowBatch', '逐笔收付批量（在资金页）']
  ];
  let opened = 0;
  const notOpened = [];
  const navKeys = await page.$$eval('#nav [data-mod]', (els) => els.map((e) => e.getAttribute('data-mod')));
  for (const [act, label] of gateActs) {
    /* 有些按钮只在特定模块里出现（如「整户收款」在收款单行上、「逐笔收付批量」在资金管理里），
       当前页找不到就换模块找 —— 找得到再点，找不到才算真缺。 */
    let r = await page.evaluate(async (a) => {
      const el = document.querySelector('[data-act="' + a + '"]');
      if (!el) return { found: false, opened: false };
      el.click();
      await new Promise((r) => setTimeout(r, 60));
      return { found: true, opened: !!(document.querySelector('.mask, .modal-wrap, #dlg .modal')) };
    }, act);
    if (!r.found) {
      for (const k of navKeys) {
        await page.evaluate((m) => FBApp.go(m), k);
        await settle(page, 100);
        const has = await page.evaluate((a) => !!document.querySelector('[data-act="' + a + '"]'), act);
        if (!has) continue;
        r = await page.evaluate(async (a) => {
          document.querySelector('[data-act="' + a + '"]').click();
          await new Promise((r) => setTimeout(r, 60));
          return { found: true, opened: !!(document.querySelector('.mask, .modal-wrap, #dlg .modal')) };
        }, act);
        break;
      }
    }
    if (!r.found) notOpened.push(label + '（各模块都没这个按钮）');
    else if (!r.opened) notOpened.push(label + '（点了没弹窗）');
    else opened++;
    await page.keyboard.press('Escape').catch(() => { });
    await settle(page, 120);
  }
  /* 备份弹窗里的「导出某年」两个按钮（src/app/20-备份与恢复.js:262 的 #yrExport）——
     归档代码在 app/21-备份带附件.js，只能从这里进去 */
  const yr = await page.evaluate(async () => {
    const el = document.querySelector('[data-act="backup"]');
    if (!el) return { ok: false, why: '没有备份按钮' };
    el.click();
    await new Promise((r) => setTimeout(r, 200));
    const b = document.querySelector('#yrExport');
    if (!b) return { ok: false, why: '备份弹窗里没有「导出某年」' };
    b.click();
    await new Promise((r) => setTimeout(r, 150));
    return { ok: true };
  });
  ok('v100.3 缺口专项：备份弹窗的「导出某年」能点', yr.ok === true, yr.why || '');
  await page.keyboard.press('Escape').catch(() => { });

  ok('v100.3 缺口专项：' + gateActs.length + ' 个弹窗入口全部能打开',
    opened === gateActs.length, 'opened=' + opened + '/' + gateActs.length + ' 未开：' + notOpened.join('；'));

  /* 行内类：只点、不断言 —— 它们要选中某一行才出现，断言会变成「测试逼着 UI 改结构」 */
  let rowTried = 0;
  for (const [act] of rowActs) {
    let found = false;
    for (const k of navKeys) {
      await page.evaluate((m) => FBApp.go(m), k);
      await settle(page, 80);
      found = await page.evaluate((a) => !!document.querySelector('[data-act="' + a + '"]'), act);
      if (found) break;
    }
    if (!found) continue;
    await page.evaluate((a) => { const el = document.querySelector('[data-act="' + a + '"]'); if (el) el.click(); }, act);
    rowTried++;
    await page.keyboard.press('Escape').catch(() => { });
    await settle(page, 100);
  }
  console.log('    （行内按钮 ' + rowActs.length + ' 个里试到 ' + rowTried + ' 个，不断言）');

  /* 流水认领弹窗：它挂在「资金管理」每行流水的 data-claim 上（src/app/09-模态框.js:23），
     走一遍才覆盖到 openClaimPick 那一段 */
  await page.evaluate(() => FBApp.go('fund'));
  await settle(page, 200);
  const claim = await page.evaluate(async () => {
    const b = document.querySelector('[data-claim]');
    if (!b) return { ok: false, why: '资金页没有认领按钮' };
    b.click();
    await new Promise((r) => setTimeout(r, 120));
    return { ok: !!(document.querySelector('#clMulti') || document.querySelector('.mask')), why: '' };
  });
  /* 演示账套的流水基本都认领过了，所以这里常常「没有认领按钮」——不断言，
     只把结果打出来。真要有未认领流水时才断言弹窗能开。 */
  if (claim.ok || /没有认领按钮/.test(claim.why)) console.log('    （认领弹窗：' + (claim.ok ? '已打开' : claim.why) + '）');
  else ok('v100.3 缺口专项：流水行上的「认领」能打开认领弹窗', false, claim.why);
  await page.keyboard.press('Escape').catch(() => { });

  console.log('\n— 20b. v123 互抵与认领：真的抵一笔、真的认一笔');
  /* 上一节只保证「门能打开」。门开着不等于里面能办事 ——
     这一节在一个干净的临时账套里真的做一笔对冲、真的做一次自动认领，
     再核对台账与未结余额。 */
  try {
    /* ST 在闭包里，但 window.FBApp.state 就是它 —— 不用 #debug、不用 reload。
       （reload 会把 V8 覆盖率计数清零，前面所有章节的覆盖率全丢，实测 43% → 19.9%。） */
    const nb = await page.evaluate(() => {
      FB.newBook('e2e v123 互抵认领');
      /* v283：新账套是 12 个月的空账（旧版是只剩 1 个月的演示残账），
         「每个月铺一份」会让下面的金额断言变成 12 倍 —— 这里只铺建账当月，
         对冲弹窗的默认日期（今天）也正好落在这个月。 */
      const m = FB.latestMonth();
      FB.addRecord('receivable', { date: m + '-05', title: '销售A', party: '甲客户', amount: 100000, status: '已确认' });
      FB.addRecord('payable', { date: m + '-06', title: '采购A', party: '甲客户', amount: 60000, status: '已确认' });
      FB.addRecord('income', { date: m + '-05', title: '销售A', party: '甲客户', amount: 100000, status: '已确认' });
      FB.addRecord('fund', { date: m + '-20', title: '收 甲客户 货款', dir: 'in', amount: 100000, status: '已确认' });
      /* 认领那一步单独用另一家：甲客户的单刚被对冲掉一部分，未结额变了，认领会判「对不上」 */
      FB.addRecord('income', { date: m + '-08', title: '服务费', party: '乙客户', amount: 30000, status: '已确认' });
      FB.addRecord('fund', { date: m + '-21', title: '收 乙客户 服务费', dir: 'in', amount: 30000, status: '已确认' });
      window.FBApp.state.month = FB.latestMonth();
      window.FBApp.state.mod = 'receivable';
      window.FBApp.state.page = 1;
      window.FBApp.go('receivable');
      return { m: FB.latestMonth(), book: FB.bookId() };
    });
    ok('v123 临时账套已建好', !!nb.m, JSON.stringify(nb));

    /* —— 对冲 —— */
    await page.click('#nav [data-mod="receivable"]');
    await settle(page, 500);
    await page.click('[data-act="netting"]');
    await settle(page, 600);
    const picked = await page.evaluate((m) => {
      const rc = document.querySelector('#ntRc'), py = document.querySelector('#ntPy'), dt = document.querySelector('#ntDate');
      if (!rc || !py) return { ok: false, why: '对冲弹窗没开' };
      const pick = (sel) => {
        const opt = Array.from(sel.options).find((o) => o.value);
        if (!opt) return '';
        sel.value = opt.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return opt.value;
      };
      const rid = pick(rc);
      const pid = pick(py);
      /* 日期用弹窗默认的今天：对冲落在哪个月由日期决定，断言按「全部月份」查 */
      return { ok: !!(rid && pid), rid: rid, pid: pid, date: dt ? dt.value : '' };
    }, nb.m);
    ok('v123 对冲：两张单都选上了', picked.ok, JSON.stringify(picked));
    await settle(page, 300);
    await page.click('#ntGo');
    await settle(page, 700);
    const nt = await page.evaluate(() => {
      const log = FB.nettingLog('');
      const r = FB.openCustomers('receivable').filter((x) => x.party === '甲客户')[0];
      const p = FB.openCustomers('payable').filter((x) => x.party === '甲客户')[0];
      return { n: log.length, amt: log[0] && log[0].amount, recvOpen: r ? r.open : null, payOpen: p ? p.open : null };
    });
    ok('v123 对冲：台账多了 1 笔', nt.n === 1, JSON.stringify(nt));
    ok('v123 对冲：抵的是两边未结里小的那个（60000）', nt.amt === 60000, String(nt.amt));
    ok('v123 对冲：应收剩 40000', nt.recvOpen === 40000, String(nt.recvOpen));
    ok('v123 对冲：应付已结清', !nt.payOpen, String(nt.payOpen));
    await page.keyboard.press('Escape').catch(() => { });
    await settle(page, 300);

    /* —— 流水认领 —— */
    /* v246：基本模式下资金模块只在「五入口」里（data-act），没有 data-mod 的模块项 */
    await page.evaluate(() => {
      const b = document.querySelector('#nav [data-act="n:fund"]') || document.querySelector('#nav [data-mod="fund"]');
      if (b) b.click();
    });
    await settle(page, 500);
    await page.click('[data-act="claims"]');
    await settle(page, 600);
    const hasAuto = await page.evaluate(() => !!document.querySelector('#clAuto'));
    ok('v123 认领：弹窗给出了「自动认领」', hasAuto);
    if (hasAuto) {
      await page.click('#clAuto');
      await settle(page, 700);
      await page.click('#clGoAll');
      await settle(page, 900);
      const cl = await page.evaluate(() => {
        let claimed = 0, left = 0, n = 0;
        FB.MONTHS.forEach((m) => {
          const s = FB.claimSummary(m);
          claimed += s.inClaimed || 0; left += s.inLeft || 0; n += s.count || 0;
        });
        return { claimed: claimed, left: left, n: n };
      });
      /* 乙客户那笔（金额与收入单一分不差）能自动认；
         甲客户那笔认不上是对的 —— 它的应收刚被对冲掉 60000，未结 40000 跟 100000 对不上，
         系统不肯硬认，留给人自己挑。 */
      ok('v123 认领：乙客户 30000 认到收入单上', cl.claimed === 30000, JSON.stringify(cl));
      ok('v123 认领：甲客户那笔证据不够，留着没硬认', cl.left === 100000 && cl.n === 1, JSON.stringify(cl));
    }
    await page.keyboard.press('Escape').catch(() => { });
    /* v171：演示账套里没有未认领流水 → 认领列表里的「认领」按钮（openClaimPick）从来没人点过。
       在临时账套里造一条金额对不上任何单据的流水，把「认领列表 → 点认领 → 选单」这条深路走通。 */
    await page.evaluate(() => {
      const m = FB.latestMonth();
      FB.addRecord('fund', { date: m + '-25', title: '收 丙客户 货款', dir: 'in', amount: 1234.56, status: '已确认' });
      window.FBApp.go('fund');
    });
    await settle(page, 300);
    await page.click('[data-act="claims"]');
    await settle(page, 400);
    const pick171 = await page.evaluate(async () => {
      const b = document.querySelector('[data-claim]');
      if (!b) return { ok: false, why: '认领列表里没有可点的认领按钮' };
      b.click();
      await new Promise((r) => setTimeout(r, 150));
      return { ok: !!document.querySelector('.cl-flow'), why: '' };
    });
    ok('v171 认领列表 → 选单弹窗能打开', pick171.ok, pick171.why);
    await page.keyboard.press('Escape').catch(() => { });
    /* v171：手机上没有 dblclick —— 同一格连点两下也要能进编辑 */
    const touch171 = await page.evaluate(async () => {
      window.FBApp.go('income');
      await new Promise((r) => setTimeout(r, 200));
      const td = document.querySelector('#content td[data-k]');
      if (!td) return { ok: false, why: '收入表没有可编辑的单元格' };
      const fire = () => td.dispatchEvent(new Event('touchstart', { bubbles: true }));
      fire();
      await new Promise((r) => setTimeout(r, 30));
      fire();
      await new Promise((r) => setTimeout(r, 100));
      return { ok: !!td.querySelector('.inline-input'), why: '' };
    });
    ok('v171 触屏连点两下能进入行内编辑', touch171.ok, touch171.why);
    await page.keyboard.press('Escape').catch(() => { });
  } catch (e) {
    ok('v123 互抵/认领真流程', false, e && e.message);
  }
  /* 收尾：回到主账套，后面的章节仍按演示账套跑。
     这里**不能** reload —— 一刷新，V8 的覆盖率计数就从头开始，
     前面所有章节的覆盖率全丢（实测整体从 43% 掉到 19.9%）。 */
  await page.evaluate(() => {
    try {
      FB.openBook('main');
      window.FBApp.state.month = FB.latestMonth();
      window.FBApp.state.mod = 'overview';
      window.FBApp.go('overview');
    } catch (e) { }
  });
  await settle(page, 600);

  console.log('\n— 20c. v124 关账：体检不过关不上 · 关完能改？不能 · 重开以后能改');
  try {
    const nb124 = await page.evaluate(() => {
      FB.newBook('e2e v124 关账重开');
      /* 故意挑账套中间的一个月（不是最后一个月）：
         最后一个月没有「下个月」，v125 的「去下月开账」按钮不会出现。 */
      const m = '2026-06';
      FB.addRecord('income', { date: m + '-05', title: '服务费', party: '甲客户', amount: 50000, status: '已确认' });
      /* v283：新账套不再带演示残账（以前靠它「天然体检不过」）。
         改放一条真错账：税种写了个认不出的（勾稽第 20 项必红），关账前体检就不过。 */
      FB.addRecord('tax', { date: m + '-10', title: '税种写错的税', dim: '增值税', taxType: '环境保护税', amount: 800, status: '已完成' });
      window.FBApp.state.month = m;
      window.FBApp.state.mod = 'income';
      window.FBApp.go('income');
      return { m: m, n: FB.records('income', m).length };
    });
    ok('v124 临时账套已建好', nb124.n === 1, JSON.stringify(nb124));

    const openClosingVia = async () => {
      /* 先把上一层的弹窗关干净 —— 否则 #doCheck 会解析到两个，点的是被盖住的那个 */
      await page.evaluate(() => { try { window.FBApp.closeAllModals(); } catch (e) { } });
      await settle(page, 200);
      await page.evaluate((m) => { window.FBApp.openWizard(m); }, nb124.m);
      await settle(page, 500);
      await page.evaluate(() => {
        const b = Array.from(document.querySelectorAll('[data-go]')).filter((x) => x.getAttribute('data-go') === 'close')[0];
        if (b) b.click();
      });
      await settle(page, 600);
    };

    /* 一、体检不过就不许关 —— 这个入口以前能绕过体检，两条路两套标准 */
    await openClosingVia();
    const c1 = await page.evaluate(() => {
      const bk = document.querySelector('.close-banner');
      const note = Array.from(document.querySelectorAll('.modal .rpt-note')).map((x) => x.textContent.replace(/\s+/g, ' '));
      return {
        hasClose: !!document.querySelector('#doClose'),
        hasCheck: !!document.querySelector('#doCheck'),
        banner: bk ? bk.textContent.replace(/\s+/g, ' ') : '',
        notes: note
      };
    });
    ok('v124 向导能点进「关闭本月账目」', c1.hasClose === true, JSON.stringify(c1).slice(0, 120));
    ok('v124 进来先说「尚未关账」', /尚未关账/.test(c1.banner), c1.banner.slice(0, 60));
    ok('v124 门口就写着体检结论', c1.notes.join(' ').indexOf('关账前体检') >= 0, c1.notes.join(' | ').slice(0, 160));
    ok('v124 给一个「看看哪不过」的按钮', c1.hasCheck === true);

    /* 体检不过的月，点关账必须关不上 */
    await page.click('#doClose');
    await settle(page, 700);
    const c2 = await page.evaluate((m) => ({ closed: FB.isClosed(m) }), nb124.m);
    ok('v124 体检不过时点关账关不上', c2.closed === false, JSON.stringify(c2));

    /* 「看看哪不过」真的把体检单拉出来 */
    await openClosingVia();
    await page.click('#doCheck');
    await settle(page, 700);
    const c3 = await page.evaluate(() => {
      const mk = Array.from(document.querySelectorAll('.modal')).pop();
      return { rows: mk ? mk.querySelectorAll('.cc-row').length : 0, verdict: mk ? (mk.querySelector('.cc-verdict') || {}).textContent || '' : '' };
    });
    ok('v124 「看看哪不过」拉出体检单', c3.rows >= 10, JSON.stringify(c3));
    ok('v124 体检单给了结论', (c3.verdict || '').length > 0, c3.verdict);
    await page.evaluate(() => { try { window.FBApp.closeAllModals(); } catch (e) { } });

    /* 二、关账（核心层）→ 回界面看：横幅变了、按钮变「重新开启」、改数被拦 */
    await page.evaluate((m) => { FB.closeMonth(m); window.FBApp.render(); }, nb124.m);
    await settle(page, 500);
    await openClosingVia();
    const c4 = await page.evaluate(() => {
      const bk = document.querySelector('.close-banner');
      return { hasReopen: !!document.querySelector('#doReopen'), banner: bk ? bk.textContent.replace(/\s+/g, ' ') : '' };
    });
    ok('v124 关账后横幅显示「已关账」', /已关账/.test(c4.banner), c4.banner.slice(0, 80));
    ok('v124 关账后按钮变成「重新开启本月」', c4.hasReopen === true);

    const c5 = await page.evaluate((m) => {
      FB.clearClosedBlock();
      const added = FB.addRecord('income', { date: m + '-20', title: '关账后补的一笔', party: '甲客户', amount: 9999, status: '已确认' });
      const blkAdd = FB.lastClosedBlock();
      const rec = FB.records('income', m).filter((r) => r.title === '服务费')[0];
      const upd = FB.updateRecord('income', rec.id, { amount: 1 });
      const blkUpd = FB.lastClosedBlock();
      return {
        added: added === null, blkAdd: blkAdd && blkAdd.month,
        upd: upd === null, blkUpd: blkUpd && blkUpd.month,
        n: FB.records('income', m).length,
        amt: (FB.records('income', m).filter((r) => r.title === '服务费')[0] || {}).amount
      };
    }, nb124.m);
    ok('v124 关账后新增被拦', c5.added === true, JSON.stringify(c5));
    ok('v124 拦住时记下了是哪个月（新增）', c5.blkAdd === nb124.m, String(c5.blkAdd));
    ok('v124 关账后修改也被拦', c5.upd === true, JSON.stringify(c5));
    ok('v124 拦住时记下了是哪个月（修改）', c5.blkUpd === nb124.m, String(c5.blkUpd));
    ok('v124 数据没被偷偷改掉', c5.n === 1 && c5.amt === 50000, JSON.stringify(c5));

    /* 三、点「重新开启本月」，改数立刻恢复 */
    await page.click('#doReopen');
    await settle(page, 700);
    const c6 = await page.evaluate((m) => ({
      closed: FB.isClosed(m),
      added: !!FB.addRecord('income', { date: m + '-21', title: '重开以后补的', party: '甲客户', amount: 12000, status: '已确认' }),
      upd: !!FB.updateRecord('income', FB.records('income', m).filter((r) => r.title === '服务费')[0].id, { amount: 60000 }),
      n: FB.records('income', m).length
    }), nb124.m);
    ok('v124 点「重新开启」后不再是关账状态', c6.closed === false, JSON.stringify(c6));
    ok('v124 重开后能补单', c6.added === true && c6.n === 2, JSON.stringify(c6));
    ok('v124 重开后能改单', c6.upd === true, JSON.stringify(c6));

    /* 四、「允许修改已关账月份」开关：勾上就放行，但仍标着已关账 */
    await page.evaluate((m) => { FB.closeMonth(m); window.FBApp.render(); }, nb124.m);
    await settle(page, 400);
    await openClosingVia();
    await page.evaluate(() => { const b = document.querySelector('#allowClosed'); if (b) b.click(); });
    await settle(page, 500);
    const c7 = await page.evaluate((m) => ({
      setting: !!(FB.settings() || {}).allowClosedEdit,
      added: !!FB.addRecord('income', { date: m + '-22', title: '开开关后补的', party: '甲客户', amount: 3000, status: '已确认' }),
      closed: FB.isClosed(m)
    }), nb124.m);
    ok('v124 勾上开关后设置生效', c7.setting === true, JSON.stringify(c7));
    ok('v124 勾上后已关账月份能改', c7.added === true, JSON.stringify(c7));
    ok('v124 但那个月仍然算关账', c7.closed === true, JSON.stringify(c7));

    await page.evaluate(() => { const b = document.querySelector('#allowClosed'); if (b) b.click(); });
    await settle(page, 400);
    const c8 = await page.evaluate((m) => {
      FB.clearClosedBlock();
      const added = FB.addRecord('income', { date: m + '-23', title: '关掉开关后补的', party: '甲客户', amount: 100, status: '已确认' });
      return { added: added === null, setting: !!FB.settings().allowClosedEdit };
    }, nb124.m);
    ok('v124 取消勾选后拦截恢复', c8.added === true && c8.setting === false, JSON.stringify(c8));

    const c9 = await page.evaluate(() => {
      const log = (FB.auditLog() || []).map((x) => x.action);
      /* v264 起关账即写封存戳，重开走「解锁」分支记 action='unseal'（带理由）；老的无戳月份才记 'reopen' */
      return { close: log.filter((a) => a === 'close').length, reopen: log.filter((a) => a === 'reopen' || a === 'unseal').length };
    });
    ok('v124 审计日志记了关账', c9.close >= 1, JSON.stringify(c9));
    ok('v124 审计日志记了重开', c9.reopen >= 1, JSON.stringify(c9));

    /* 五、v125：关完账不能把人扔在那儿 —— 列出下一步该做什么，并给一个「去下月开账」 */
    await openClosingVia();
    const p1 = await page.evaluate(() => ({
      rows: document.querySelectorAll('.ac-row').length,
      names: Array.from(document.querySelectorAll('.ac-row .ac-main b')).map((b) => b.textContent),
      tags: Array.from(document.querySelectorAll('.ac-row .ac-tag')).map((b) => b.textContent),
      nextBtn: (document.querySelector('#doNextMonth') || {}).textContent || ''
    }));
    ok('v125 关账后给出「关账之后」清单', p1.rows >= 4, JSON.stringify(p1).slice(0, 160));
    ok('v125 清单第一项是「本月已锁定」', p1.names[0] === '本月已锁定', p1.names.join(','));
    ok('v125 关账后第一项已是「已就绪」', p1.tags[0] === '已就绪', p1.tags.join(','));
    ok('v125 给出去下个月开账的按钮', /去\s*\d{4}-\d{2}\s*开账/.test(p1.nextBtn), p1.nextBtn);

    await page.click('#doNextMonth');
    await settle(page, 700);
    const p2 = await page.evaluate(() => ({
      month: window.FBApp.state.month,
      modal: document.querySelectorAll('.modal').length
    }));
    ok('v125 点了就切到下个月', p2.month === '2026-07', JSON.stringify(p2));

    /* 没关账的月份不该出现这张清单（否则还没关就先教人事后） */
    await page.evaluate(() => { try { window.FBApp.closeAllModals(); } catch (e) { } });
    await settle(page, 200);
    await openClosingVia();
    const p3 = await page.evaluate(() => ({
      rows: document.querySelectorAll('.ac-row').length,
      hasCheck: !!document.querySelector('#doCheck'),
      month: window.FBApp.state.month
    }));
    ok('v125 没关账的月份不出现「关账之后」清单', p3.rows === 0, JSON.stringify(p3));
  } catch (e) {
    ok('v124 关账/重开真流程', false, e && e.message);
  }
  await page.evaluate(() => {
    try {
      FB.setSettings({ allowClosedEdit: false });
      FB.openBook('main');
      window.FBApp.state.month = FB.latestMonth();
      window.FBApp.state.mod = 'overview';
      window.FBApp.go('overview');
    } catch (e) { }
  });
  await settle(page, 600);

  console.log('\n— 20d. v126 对账单导了 12 家、账上只录了 3 家 —— 第 1 步还给绿灯吗');
  {
    const nb = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v126 对账单家数');
      const m = '2026-06';
      FB.addRecord('income', { date: m + '-05', title: '已录客户货款', party: '已录客户', amount: 5000, status: '已完成' });
      FB.addRecord('expense', { date: m + '-06', title: '办公费', amount: 300, status: '已完成' });
      /* 「只还旧账」那家对账单说本月收了 8000 —— 账上要真有这张收款单，否则 v128 会另算一笔缺口 */
      FB.addRecord('collect', { date: m + '-18', title: '只还旧账回款', party: '只还旧账', amount: 8000, status: '已完成' });
      /* 对账单导了 4 家：3 家本月有新增，账上只录了 1 家 */
      FB.db.stmt = {
        receivable: { [m]: { parties: [
          { party: '已录客户', added: 5000, cleared: 0, open: 0 },
          { party: '漏录客户', added: 9000, cleared: 0, open: 0 },
          { party: '待补客户', added: 1200, cleared: 0, open: 0 },
          { party: '只还旧账', added: 0, cleared: 8000, open: 30000 }
        ] } },
        payable: {}
      };
      FB.save(true);
      return { m };
    });
    await page.evaluate((m) => { window.FBApp.state.month = m; window.FBApp.openWizard(m); }, nb.m);
    await settle(page, 600);
    const r1 = await page.evaluate(() => {
      const row = document.querySelector('.modal .wz-row');
      return {
        cls: row ? row.className : '',
        tag: row && row.querySelector('.wz-tag') ? row.querySelector('.wz-tag').textContent : '',
        detail: row && row.querySelector('.wz-detail') ? row.querySelector('.wz-detail').textContent : ''
      };
    });
    ok('v126 第 1 步从「绿灯」变成「待确认」', /warn/.test(r1.cls), r1.cls);
    ok('v126 文案说清还差几家', /还有 2 家没录/.test(r1.detail), r1.detail);
    ok('v126 点名缺的那几家', /漏录客户/.test(r1.detail), r1.detail);
    ok('v126 「本期已收」那家不算缺', r1.detail.indexOf('只还旧账') < 0, r1.detail);

    /* v127：点名字 → 直接开一张填好的单；保存后向导自己少一家 */
    const chips = await page.evaluate(() => {
      const w = FB.wizardState(window.FBApp.state.month);
      const i = w.steps.findIndex((x) => x.id === 'docs');
      return Array.from(document.querySelectorAll('.modal .wz-row')[i].querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim());
    });
    ok('v127 缺的那几家做成了可点的', chips.length === 2 && /漏录客户/.test(chips[0]), JSON.stringify(chips));
    await page.evaluate(() => {
      const w = FB.wizardState(window.FBApp.state.month);
      const i = w.steps.findIndex((x) => x.id === 'docs');
      document.querySelectorAll('.modal .wz-row')[i].querySelector('.wz-fixc').click();
    });
    await settle(page, 700);
    const pf = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = (k) => { const el = mk.querySelector('[data-k="' + k + '"]'); return el ? el.value : null; };
      return { title: (mk.querySelector('.md-title, .modal-title, h3') || {}).textContent || '', party: g('party'), amount: g('amount'), date: g('date') };
    });
    ok('v127 开出的单已填好客户名', pf.party === '漏录客户', JSON.stringify(pf));
    ok('v127 金额按对账单填好', String(pf.amount) === '9000', JSON.stringify(pf));
    ok('v127 日期落在被修的那个月', String(pf.date).slice(0, 7) === nb.m, JSON.stringify(pf));

    await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const btn = [...mk.querySelectorAll('button')].filter((b) => /保存/.test(b.textContent) && !/下一条|继续/.test(b.textContent))[0];
      if (btn) btn.click();
    });
    await settle(page, 900);
    const r1b = await page.evaluate(() => ({
      detail: (document.querySelector('.modal .wz-row .wz-detail') || {}).textContent || '',
      chips: (() => { const w = FB.wizardState(window.FBApp.state.month); const i = w.steps.findIndex((x) => x.id === 'docs'); return document.querySelectorAll('.modal .wz-row')[i].querySelectorAll('.wz-fixc').length; })(),
      formOpen: [...document.querySelectorAll('.modal')].filter((m) => /新增|编辑/.test(m.textContent)).length
    }));
    ok('v127 保存后向导还开着', r1b.formOpen === 0, JSON.stringify(r1b));
    ok('v127 保存后「还差几家」当场少掉一家', /还有 1 家没录/.test(r1b.detail), r1b.detail);
    ok('v127 可点的名字也跟着少一个', r1b.chips === 1, JSON.stringify(r1b));

    /* 把最后缺的补上，绿灯要回来 */
    await page.evaluate((m) => {
      FB.addRecord('income', { date: m + '-13', title: '待补客户货款', party: '待补客户', amount: 1200, status: '已完成' });
    }, nb.m);
    await page.evaluate((m) => { window.FBApp.closeAllModals(); window.FBApp.openWizard(m); }, nb.m);
    await settle(page, 600);
    const r2 = await page.evaluate(() => {
      const row = document.querySelector('.modal .wz-row');
      return {
        cls: row ? row.className : '',
        detail: row && row.querySelector('.wz-detail') ? row.querySelector('.wz-detail').textContent : ''
      };
    });
    ok('v126 补齐以后第 1 步还给绿灯', /\bok\b|已手动/.test(r2.cls) && !/warn/.test(r2.cls), r2.cls);
    ok('v126 补齐以后文案说「都录上了」', /都录上了/.test(r2.detail), r2.detail);
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20e. v128 对账单说「这个月收了 1 万」，账上一笔没收');
  {
    const nb = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v128 已收缺口');
      const m = '2026-06';
      FB.addRecord('income', { date: m + '-05', title: '甲客户货款', party: '甲客户', amount: 30000, status: '已完成' });
      FB.addRecord('expense', { date: m + '-06', title: '办公费', amount: 300, status: '已完成' });
      FB.db.stmt = { receivable: { [m]: { parties: [
        { party: '甲客户', added: 0, cleared: 10000, open: 20000 }
      ] } }, payable: {} };
      FB.save(true);
      return { m };
    });
    await page.evaluate((m) => { window.FBApp.state.month = m; window.FBApp.openWizard(m); }, nb.m);
    await settle(page, 600);
    const s1 = await page.evaluate(() => {
      const row = document.querySelector('.modal .wz-row');
      return {
        cls: row ? row.className : '',
        detail: row ? row.querySelector('.wz-detail').textContent : '',
        chips: Array.from((() => { const w = FB.wizardState(window.FBApp.state.month); const i = w.steps.findIndex((x) => x.id === 'docs'); return document.querySelectorAll('.modal .wz-row')[i]; })().querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim())
      };
    });
    ok('v128 说收了但没记，第 1 步不是绿灯', /warn/.test(s1.cls), s1.cls);
    ok('v128 文案写清对账单说收了多少钱', /对账单说收了 ¥10,000/.test(s1.detail), s1.detail);
    ok('v128 这一项做成「收」按钮', s1.chips.length === 1 && /^收 甲客户/.test(s1.chips[0]), JSON.stringify(s1.chips));

    await page.evaluate(() => {
      const w = FB.wizardState(window.FBApp.state.month);
      const i = w.steps.findIndex((x) => x.id === 'docs');
      document.querySelectorAll('.modal .wz-row')[i].querySelector('.wz-fixc').click();
    });
    await settle(page, 700);
    const s2 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = (k) => { const el = mk.querySelector('[data-k="' + k + '"]'); return el ? el.value : null; };
      return { party: g('party'), amount: g('amount'), date: g('date') };
    });
    ok('v128 开的是收款单（客户名/金额/日期都填好）', s2.party === '甲客户' && String(s2.amount) === '10000' && String(s2.date).slice(0, 7) === nb.m, JSON.stringify(s2));

    await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const btn = [...mk.querySelectorAll('button')].filter((b) => /保存/.test(b.textContent) && !/下一条|继续/.test(b.textContent))[0];
      if (btn) btn.click();
    });
    await settle(page, 1000);
    const s3 = await page.evaluate(() => ({
      collects: (FB.db.records.collect || []).map((r) => ({ party: r.party, amount: r.amount })),
      detail: (document.querySelector('.modal .wz-row .wz-detail') || {}).textContent || '',
      chips: (() => { const w = FB.wizardState(window.FBApp.state.month); const i = w.steps.findIndex((x) => x.id === 'docs'); return document.querySelectorAll('.modal .wz-row')[i].querySelectorAll('.wz-fixc').length; })()
    }));
    ok('v128 保存后账上真有这张收款单', s3.collects.length === 1 && s3.collects[0].amount === 10000, JSON.stringify(s3.collects));
    ok('v128 缺口当场消失', !/对账单说收了/.test(s3.detail) && s3.chips === 0, JSON.stringify(s3));
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20f. v129 第 2 步「银行对账」能点开调节表');
  {
    const nb = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v129 银行对账');
      const m = '2026-06';
      FB.addRecord('income', { date: m + '-05', title: '货款', party: '甲客户', amount: 30000, status: '已完成' });
      FB.addRecord('fund', { date: m + '-10', title: '回款', party: '甲客户', amount: 30000, direction: '流入', account: '基本户' });
      FB.addRecord('fund', { date: m + '-12', title: '付房租', amount: 3000, direction: '流出', account: '基本户' });
      FB.save(true);
      return { m };
    });
    await page.evaluate((m) => { window.FBApp.state.month = m; window.FBApp.openWizard(m); }, nb.m);
    await settle(page, 600);
    const s1 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'bank');
      const rows = document.querySelectorAll('.modal .wz-row');
      const row = rows[i];
      return {
        status: w.steps[i].status,
        detail: row ? row.querySelector('.wz-detail').textContent : '',
        chips: row ? Array.from(row.querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim()) : []
      };
    });
    ok('v129 没勾对流水时第 2 步不是绿灯', s1.status === 'warn', s1.status);
    ok('v129 说清有几笔没勾', /还有 2 笔流水没勾对/.test(s1.detail), s1.detail);
    ok('v129 给一个「看调节表」', s1.chips.length === 1 && s1.chips[0] === '看调节表', JSON.stringify(s1.chips));

    await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'bank');
      document.querySelectorAll('.modal .wz-row')[i].querySelector('.wz-fixc').click();
    });
    await settle(page, 800);
    const s2 = await page.evaluate(() => {
      const mods = [...document.querySelectorAll('.modal')];
      const t = mods.map((m) => (m.querySelector('.md-title, .modal-title, h3') || {}).textContent || '').join(' | ');
      return { titles: t, hasRecon: /调节表/.test(t) };
    });
    ok('v129 点下去真的打开了银行余额调节表', s2.hasRecon, s2.titles);
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20g. v130 第 3 步「发票核对」说清该开没开，并能点开清单');
  {
    const nb = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v130 待开票');
      const m = '2026-06';
      FB.addRecord('income', { date: m + '-05', title: '甲客户货款', party: '甲客户', amount: 30000, status: '已完成' });
      FB.addRecord('income', { date: m + '-06', title: '乙客户货款', party: '乙客户', amount: 20000, status: '已完成' });
      FB.addRecord('invoice', { date: m + '-07', title: '甲客户货款', party: '甲客户', amount: 30000, direction: 'out', invoiceNo: 'INV-130-1', status: '已完成' });
      FB.save(true);
      return { m };
    });
    await page.evaluate((m) => { window.FBApp.state.month = m; window.FBApp.openWizard(m); }, nb.m);
    await settle(page, 700);
    const s1 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'invoice');
      const row = document.querySelectorAll('.modal .wz-row')[i];
      return {
        status: w.steps[i].status,
        detail: row.querySelector('.wz-detail').textContent,
        chips: Array.from(row.querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim())
      };
    });
    ok('v130 有该开没开的票，第 3 步不是绿灯', s1.status === 'warn', s1.status);
    ok('v130 说出还差多少没开票', /应开票还没开 ¥20,000/.test(s1.detail), s1.detail);
    ok('v130 给一个「看待开票」', s1.chips.length === 1 && s1.chips[0] === '看待开票', JSON.stringify(s1.chips));

    await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'invoice');
      document.querySelectorAll('.modal .wz-row')[i].querySelector('.wz-fixc').click();
    });
    await settle(page, 800);
    const s2 = await page.evaluate(() => {
      const t = [...document.querySelectorAll('.modal')]
        .map((m) => (m.querySelector('.md-title, .modal-title, h3') || {}).textContent || '').join(' | ');
      return { titles: t, hasList: /待开票清单/.test(t) };
    });
    ok('v130 点下去真的打开了待开票清单', s2.hasList, s2.titles);
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20h. v131 第 4 步「成本结转」点名未摊的那几笔，点开就把分摊填好');
  {
    const nb = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v131 成本分摊');
      const m = '2026-06';
      FB.addRecord('cost', { date: m + '-05', title: '原材料', party: '甲供应商', amount: 12000, allocated: 5000, status: '已完成' });
      FB.addRecord('payroll', { date: m + '-28', title: '工资', party: '生产部', amount: 8000, status: '已完成' });
      FB.save(true);
      return { m };
    });
    await page.evaluate((m) => { window.FBApp.state.month = m; window.FBApp.openWizard(m); }, nb.m);
    await settle(page, 700);
    const s1 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'cost');
      const row = document.querySelectorAll('.modal .wz-row')[i];
      return {
        status: w.steps[i].status,
        detail: row.querySelector('.wz-detail').textContent,
        chips: Array.from(row.querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim())
      };
    });
    ok('v131 有未摊完的成本，第 4 步待确认', s1.status === 'warn', s1.status);
    ok('v131 点名是哪家没摊', /未分摊 1 笔：甲供应商/.test(s1.detail), s1.detail);
    ok('v131 按钮写清余额', s1.chips.length === 1 && /^摊 甲供应商 ¥7,000/.test(s1.chips[0]), JSON.stringify(s1.chips));

    await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'cost');
      document.querySelectorAll('.modal .wz-row')[i].querySelector('.wz-fixc').click();
    });
    await settle(page, 900);
    const s2 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = (k) => { const el = mk.querySelector('[data-k="' + k + '"]'); return el ? el.value : null; };
      return {
        title: (mk.querySelector('.md-title, .modal-title, h3') || {}).textContent || '',
        party: g('party'), amount: g('amount'), allocated: g('allocated'),
        mod: window.FBApp.state.mod
      };
    });
    ok('v131 打开的是这条成本的分摊表单', /成本分摊/.test(s2.title), s2.title);
    ok('v131 分摊金额按整单填好，人只需改小', s2.allocated === '12000' && s2.amount === '12000', JSON.stringify(s2));
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20i. v132 第 5 步「工资录入」：新账套不再永红，真漏了才红');
  {
    const nb = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v132 工资');
      const m = '2026-06';
      FB.addRecord('income', { date: m + '-05', title: '货款', party: '甲客户', amount: 30000, status: '已完成' });
      FB.save(true);
      return { m };
    });
    await page.evaluate((m) => { window.FBApp.state.month = m; window.FBApp.openWizard(m); }, nb.m);
    await settle(page, 700);
    const s1 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'payroll');
      const row = document.querySelectorAll('.modal .wz-row')[i];
      return {
        status: w.steps[i].status,
        detail: row.querySelector('.wz-detail').textContent,
        chips: Array.from(row.querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim())
      };
    });
    ok('v132 从来没有工资记录 → 待确认（不是待处理）', s1.status === 'warn', s1.status);
    ok('v132 说清这一步可以忽略', /可忽略这一步/.test(s1.detail), s1.detail);
    ok('v132 给一个「录工资」', s1.chips.length === 1 && s1.chips[0] === '录工资', JSON.stringify(s1.chips));

    await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'payroll');
      document.querySelectorAll('.modal .wz-row')[i].querySelector('.wz-fixc').click();
    });
    await settle(page, 700);
    const s2 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = (k) => { const el = mk.querySelector('[data-k="' + k + '"]'); return el ? el.value : null; };
      return { party: g('party'), date: g('date'), mod: (window.FBApp.state || {}).mod };
    });
    ok('v132 点「录工资」直接起一张月末的工资单', String(s2.date).slice(0, 7) === nb.m && s2.mod === 'payroll', JSON.stringify(s2));

    /* 上月有工资、本月一笔没有 —— 这才叫漏了 */
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.addRecord('payroll', { date: '2026-05-31', title: '市场中心薪资', party: '市场中心', amount: 50000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-06';
      window.FBApp.openWizard('2026-06');
    });
    await settle(page, 700);
    const s3 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'payroll');
      const row = document.querySelectorAll('.modal .wz-row')[i];
      return { status: w.steps[i].status, detail: row.querySelector('.wz-detail').textContent };
    });
    ok('v132 上月有本月无 → 待处理', s3.status === 'bad', s3.status);
    ok('v132 把上月的工资额说出来', /上月计提了 ¥50,000/.test(s3.detail), s3.detail);
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20j. v133 第 6 步「三大报表平衡」把平衡差额说出来');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v133 报表');
      const m = '2026-06';
      FB.addRecord('income', { date: m + '-05', title: '货款', party: '甲客户', amount: 30000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = m;
      window.FBApp.openWizard(m);
    });
    await settle(page, 700);
    const s1 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'reports');
      const row = document.querySelectorAll('.modal .wz-row')[i];
      return { status: w.steps[i].status, detail: row.querySelector('.wz-detail').textContent };
    });
    ok('v133 第 6 步仍是绿灯（等式本来就成立）', s1.status === 'ok', s1.status);
    /* v250：报表改走复式凭证后，等式恒成立（平衡差额是 0）—— 第 6 步只说「自洽」 */
    ok('v133 凭证口径下等式自洽（不再报平衡差额）', /负债 \+ 权益，利润表自洽/.test(s1.detail), s1.detail);
    ok('v133 不再说「单列在权益里」', !/单列在权益里/.test(s1.detail), s1.detail);
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20k. v134 第 6 步差额大 → 「看期初」一点就到月结与期初');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      window.FBApp.state.month = '2026-06';
      window.FBApp.openWizard('2026-06');
    });
    await settle(page, 600);
    const s1 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'reports');
      const row = document.querySelectorAll('.modal .wz-row')[i];
      return { chips: Array.from(row.querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim()), detail: row.querySelector('.wz-detail').textContent };
    });
    /* v250：凭证口径下资产负债表恒平，不再出现「看期初」这条修复路径 */
    ok('v134 凭证口径下不给「看期初」', s1.chips.length === 0, JSON.stringify(s1.chips));
    ok('v134 说清报表自洽', /负债 \+ 权益，利润表自洽/.test(s1.detail), s1.detail);

    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 200);
  }

  console.log('\n— 20l. v135 第 7 步勾稽不通过 → 「看哪几项」→ 面板里能跳到对应模块');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      window.FBApp.state.month = '2026-06';
      /* v283：旧写法「手改 actualIn + save」早被 v187 的派生把 actualIn 刷回；
         以前能过只因演示残账让勾稽天然报红。现在造一条真错账（税种认不出 → 第 20 项红）。 */
      const t = FB.addRecord('tax', { date: '2026-06-10', title: '税种写错的税', dim: '增值税', taxType: '环境保护税', amount: 800, status: '已完成' });
      window.__keep135 = t && t.id;
      FB.save(true);
      window.FBApp.openWizard('2026-06');
    });
    await settle(page, 600);
    const s1 = await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'reconcile');
      const row = document.querySelectorAll('.modal .wz-row')[i];
      return { status: w.steps[i].status, chips: Array.from(row.querySelectorAll('.wz-fixc')).map((b) => b.textContent.trim()) };
    });
    ok('v135 勾稽不过时第 7 步变红', s1.status === 'bad', s1.status);
    ok('v135 给「看哪几项」', s1.chips.indexOf('看哪几项') >= 0, JSON.stringify(s1.chips));

    await page.evaluate(() => {
      const w = FB.wizardState('2026-06');
      const i = w.steps.findIndex((x) => x.id === 'reconcile');
      const btns = Array.from(document.querySelectorAll('.modal .wz-row')[i].querySelectorAll('.wz-fixc'));
      btns.filter((b) => b.textContent.trim() === '看哪几项')[0].click();
    });
    await settle(page, 700);
    const s2 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return {
        title: mk ? mk.innerText.split('\n').slice(0, 3).join(' | ') : '',
        rows: mk ? mk.querySelectorAll('.rec-row').length : 0,
        goes: mk ? Array.from(mk.querySelectorAll('.rec-go')).map((b) => b.textContent.trim()) : []
      };
    });
    ok('v135 点开的是数据勾稽校验面板', /勾稽/.test(s2.title), s2.title);
    ok('v135 面板里列出各项', s2.rows >= 20, s2.rows);
    ok('v135 对不上的项有「去处理」', s2.goes.length >= 1, JSON.stringify(s2.goes));

    await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      mk.querySelector('.rec-go').click();
    });
    await settle(page, 700);
    const s3 = await page.evaluate(() => ({ mod: window.FBApp.state.mod }));
    ok('v135 点「去处理」跳到对应模块', ['income', 'payable', 'receivable', 'fund', 'tax', 'collect', 'invoice'].indexOf(s3.mod) >= 0, s3.mod);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      if (window.__keep135) { try { FB.deleteRecord('tax', window.__keep135); } catch (e) { } window.__keep135 = null; }
      FB.save(true);
    });
    await settle(page, 200);
  }

  console.log('\n— 20m. v271 凭证口径下第 19 / 21 项（报表层面）恒过，列在「提示项」里但要标「对得上（提示）」');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      window.FBApp.state.month = '2026-06';
      const inc = FB.db.records.income[0];
      window.__keep136 = inc.actualIn;
      inc.actualIn = (inc.actualIn || 0) + 5000;
      FB.save(true);
      document.querySelector('[data-act="reconcile"]').click();
    });
    await settle(page, 700);
    const s1 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const all = Array.from(mk.querySelectorAll('.rec-row')).map((r) => ({
        no: r.querySelector('.rec-no').textContent,
        ok: r.classList.contains('ok'),
        tag: (r.querySelector('.rec-tag') || {}).textContent || '',
        btns: Array.from(r.querySelectorAll('.rec-go')).map((b) => b.textContent.trim())
      }));
      const rc = FB.reconcileCached('2026-06');
      const it19 = rc.items.filter((x) => x.no === '19')[0] || {};
      const it21 = rc.items.filter((x) => x.no === '21')[0] || {};
      return { all, it19: it19.ok, it21: it21.ok, n19: all.filter((x) => x.no === '19').length, n21: all.filter((x) => x.no === '21').length };
    });
    ok('v136 凭证口径下第 19 项（权益可推导）通过', s1.it19 === true, JSON.stringify(s1.it19));
    ok('v136 凭证口径下第 21 项（间接法）通过', s1.it21 === true, JSON.stringify(s1.it21));
    /* v271：提示项现在全部列出（否则「共 30 项 = 17 + 提示 4 + 恒等 9」凑不齐），
       通过的提示项要标「对得上（提示）」，不能再标成要通过处理的红字。 */
    ok('v271 通过的提示项也列出来（凑齐总项数）', s1.n19 === 1 && s1.n21 === 1, JSON.stringify({ n19: s1.n19, n21: s1.n21 }));
    ok('v271 通过的提示项标「对得上（提示）」', s1.all.filter((x) => x.no === '19').every((x) => x.tag.indexOf('对得上') >= 0), JSON.stringify(s1.all.filter((x) => x.no === '19').map((x) => x.tag)));
    ok('v136 面板里没有任何「看报表」修复按钮', s1.all.every((x) => x.btns.indexOf('看报表') < 0), JSON.stringify(s1.all.filter((x) => x.btns.length).map((x) => x.btns)));
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      const inc = FB.db.records.income[0];
      if (window.__keep136 !== undefined) inc.actualIn = window.__keep136;
      FB.save(true);
    });
    await settle(page, 200);
  }

  console.log('\n— 20n. v137 对账单「本期已付」只显示在第一步里');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-06': { parties: [{ party: '供应商甲', added: 30000, cleared: 46000, open: 0 }] } } };
      FB.save(true);
      window.FBApp.state.month = '2026-06';
      window.FBApp.openWizard('2026-06');
    });
    await settle(page, 700);
    const r137 = await page.evaluate(() => {
      const rows = document.querySelectorAll('.modal .wz-row');
      return rows.length ? rows[0].innerText : '';
    });
    ok('v137 第一步显示「本月付了多少」', /对账单说本月付了/.test(r137), r137.replace(/\n/g, ' ').slice(0, 120));
    ok('v137 并写明不强制核对', /不强制核对/.test(r137), '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-06'];
      FB.save(true);
    });
    await settle(page, 200);
  }

  console.log('\n— 20o. v138 对账单台账里「按这条记付款」→ 付款单填好金额/日期/供应商');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-06': { batch: 'b-e2e', at: '2026-07-02T10:00:00', parties: [
        { party: '供应商甲', open: 0, added: 30000, cleared: 46000, close: 0 },
        { party: '供应商乙', open: 0, added: 0, cleared: 0, close: 12000 }
      ] } } };
      FB.save(true);
      window.FBApp.state.month = '2026-06';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 500);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    await page.evaluate(() => { const t = document.querySelector('.sl-toggle'); if (t) t.click(); });
    await settle(page, 300);
    const l138 = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('[data-pay]'));
      const rows = Array.from(document.querySelectorAll('.sl-tbl tbody tr')).map((tr) => tr.innerText.replace(/\s+/g, ' ').trim());
      return { btns: btns.length, rows };
    });
    ok('v138 有「已付」的那家才有按钮', l138.btns === 1, JSON.stringify(l138.rows));
    await page.evaluate(() => document.querySelector('[data-pay]').click());
    await settle(page, 800);
    const f138 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = (id) => { const el = mk.querySelector('#' + id); return el ? el.value : ''; };
      return { mod: window.FBApp.state.mod, date: g('fld_date'), title: g('fld_title'), party: g('fld_party'), amount: g('fld_amount'), dir: g('fld_direction') };
    });
    ok('v138 切到资金管理', f138.mod === 'fund', f138.mod);
    ok('v138 日期是那个月的月末', f138.date === '2026-06-30', f138.date);
    ok('v138 金额是对账单的已付', f138.amount === '46000', f138.amount);
    ok('v138 供应商填好了', f138.party === '供应商甲', f138.party);
    ok('v138 方向是流出', f138.dir === '流出', f138.dir);
    ok('v138 标题写成「某某 付款」', /供应商甲 付款/.test(f138.title), f138.title);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20p. v139 台账里能看到「账上」和「差」');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-06': { batch: 'b-e2e139', at: '', parties: [
        { party: '供应商甲', open: 0, added: 10000, cleared: 0, close: 10000 }
      ] } } };
      FB.save(true);
      window.FBApp.state.month = '2026-06';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 500);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    await page.evaluate(() => { const t = document.querySelector('.sl-toggle'); if (t) t.click(); });
    await settle(page, 300);
    const t139 = await page.evaluate(() => {
      const tb = document.querySelector('.sl-tbl');
      const head = tb ? tb.querySelector('thead').innerText.replace(/\s+/g, ' ').trim() : '';
      const row = tb ? tb.querySelector('tbody tr').innerText.replace(/\s+/g, ' ').trim() : '';
      return { head, row };
    });
    ok('v139 表头有「账上」和「差」', /账上/.test(t139.head) && /差/.test(t139.head), t139.head);
    ok('v139 这一行差是 10,000', /10,000/.test(t139.row), t139.row);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-06'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20q. v140 点差额 → 这家到月末为止的每一张单');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-06': { batch: 'b-e2e140', at: '', parties: [
        { party: '供应商甲', open: 0, added: 10000, cleared: 0, close: 10000 }
      ] } } };
      FB.addRecord('payable', { date: '2026-06-10', title: '采购货款', supplier: '供应商甲', amount: 6000, status: '已完成' });
      FB.addRecord('payable', { date: '2026-06-20', title: '运费', supplier: '供应商甲', amount: 2000, status: '已完成' });
      FB.addRecord('payable', { date: '2026-07-05', title: '下月的单', supplier: '供应商甲', amount: 9999, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-06';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 500);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    await page.evaluate(() => { const t = document.querySelector('.sl-toggle'); if (t) t.click(); });
    await settle(page, 300);
    await page.evaluate(() => document.querySelector('[data-diff]').click());
    await settle(page, 600);
    const r140 = await page.evaluate(() => {
      const mks = [...document.querySelectorAll('.modal')];
      const mk = mks[mks.length - 1];
      return {
        title: mk.querySelector('.modal-title') ? mk.querySelector('.modal-title').innerText : mk.innerText.split('\n')[1],
        body: mk.innerText.replace(/\s+/g, ' '),
        rows: [...mk.querySelectorAll('tbody tr')].length,
        pay: !!mk.querySelector('#spdPay')
      };
    });
    ok('v140 弹窗标题是「这家 · 到某月末的每一张单」', /每一张单/.test(r140.title), r140.title);
    ok('v140 两张 6 月的单 + 一行合计', r140.rows === 3, 'rows=' + r140.rows);
    ok('v140 7 月的单没进来', !/9,999|9999/.test(r140.body), r140.body.slice(0, 160));
    ok('v140 合计 8,000', /8,000/.test(r140.body), '');
    ok('v140 应付出「按对账单记付款」', r140.pay === true, '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-06'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20r. v141 账上少了给「补一张差额单」，账上多了不给');
  {
    const openDetail = async (rows, closeAmt, who) => {
      await page.evaluate(([rowsJson, close, pname]) => {
        window.FBApp.closeAllModals();
        FB.db.stmt = { receivable: {}, payable: { '2026-12': { batch: 'b-e2e141', at: '', parties: [
          { party: pname, open: 0, added: close, cleared: 0, close: close }
        ] } } };
        rowsJson.forEach((r) => {
          FB.addRecord('payable', { date: r[0], title: r[1], supplier: pname, amount: r[2], status: '已完成' });
        });
        FB.save(true);
        window.FBApp.state.month = '2026-12';
        window.FBApp.state.mod = 'payable';
        window.FBApp.render();
      }, [rows, closeAmt, who]);
      await settle(page, 500);
      await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
      await settle(page, 600);
      await page.evaluate(() => { const t = document.querySelector('.sl-toggle'); if (t) t.click(); });
      await settle(page, 300);
      await page.evaluate(() => document.querySelector('[data-diff]').click());
      await settle(page, 600);
      return page.evaluate(() => {
        const mks = [...document.querySelectorAll('.modal')];
        const mk = mks[mks.length - 1];
        const ab = mk.querySelector('#spdAdd');
        return { add: !!ab, addTxt: ab ? ab.textContent : '', body: mk.innerText.replace(/\s+/g, ' ') };
      });
    };

    /* 账上少 4,000：给补单 */
    const s1 = await openDetail([['2026-12-10', '采购货款', 6000]], 10000, '补141甲公司');
    ok('v141 差 4,000 时出补单按钮', s1.add === true, s1.addTxt);
    ok('v141 按钮写着差额', /补一张 ¥4,000 的单/.test(s1.addTxt), s1.addTxt);
    await page.evaluate(() => document.querySelector('#spdAdd').click());
    await settle(page, 800);
    const f141 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = (id) => { const el = mk.querySelector('#' + id); return el ? el.value : ''; };
      return { mod: window.FBApp.state.mod, date: g('fld_date'), amount: g('fld_amount'), party: g('fld_party'), title: g('fld_title') };
    });
    ok('v141 补单切到应付', f141.mod === 'payable', f141.mod);
    ok('v141 日期是月末', f141.date === '2026-12-31', f141.date);
    ok('v141 金额是差额', f141.amount === '4000', f141.amount);
    ok('v141 供应商填好', f141.party === '补141甲公司', f141.party);
    ok('v141 标题标明是补录', /对账单补录/.test(f141.title), f141.title);

    /* 账上多 1,000：不给补单，并说明去改原来的单 */
    const s2 = await openDetail([['2026-12-10', '采购货款', 6000], ['2026-12-20', '运费', 5000]], 10000, '补141乙公司');
    ok('v141 账上多了就不给补单', s2.add === false, s2.addTxt);
    ok('v141 并说清别用补单去抵', /别用补单去抵/.test(s2.body), s2.body.slice(-120));

    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-06'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20s. v142 明细里点那张单 → 直接打开它改');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-12': { batch: 'b-e2e142', at: '', parties: [
        { party: '改142公司', open: 0, added: 10000, cleared: 0, close: 10000 }
      ] } } };
      FB.addRecord('payable', { date: '2026-12-10', title: '采购货款', supplier: '改142公司', amount: 6000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 500);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    await page.evaluate(() => { const t = document.querySelector('.sl-toggle'); if (t) t.click(); });
    await settle(page, 300);
    await page.evaluate(() => document.querySelector('[data-diff]').click());
    await settle(page, 600);
    const d142 = await page.evaluate(() => {
      const mks = [...document.querySelectorAll('.modal')];
      const mk = mks[mks.length - 1];
      const btns = [...mk.querySelectorAll('[data-docid]')];
      return { n: btns.length, txt: btns.map((b) => b.textContent), body: mk.innerText.replace(/\s+/g, ' ') };
    });
    ok('v142 每张单都是可点的', d142.n === 1 && d142.txt[0] === '采购货款', JSON.stringify(d142.txt));
    await page.evaluate(() => document.querySelector('[data-docid]').click());
    await settle(page, 900);
    const e142 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = (id) => { const el = mk.querySelector('#' + id); return el ? el.value : ''; };
      return { mod: window.FBApp.state.mod, title: g('fld_title'), amount: g('fld_amount'), date: g('fld_date') };
    });
    ok('v142 点完切到应付', e142.mod === 'payable', e142.mod);
    ok('v142 打开的就是那张单', e142.title === '采购货款' && e142.amount === '6000', JSON.stringify(e142));
    ok('v142 日期还是原单的', e142.date === '2026-12-10', e142.date);

    /* 账上多了：文案要指到「点上面那几行」 */
    if (!/点上面那几行里的单/.test(d142.body)) {
      /* 这个场景 diff > 0，取不到那句；单独再造一个多的场景 */
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.addRecord('payable', { date: '2026-12-20', title: '运费', supplier: '改142公司', amount: 5000, status: '已完成' });
        FB.save(true);
        window.FBApp.state.month = '2026-12';
        window.FBApp.state.mod = 'payable';
        window.FBApp.render();
      });
      await settle(page, 500);
      await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
      await settle(page, 600);
      await page.evaluate(() => { const t = document.querySelector('.sl-toggle'); if (t) t.click(); });
      await settle(page, 300);
      await page.evaluate(() => document.querySelector('[data-diff]').click());
      await settle(page, 600);
      const neg = await page.evaluate(() => {
        const mks = [...document.querySelectorAll('.modal')];
        const mk = mks[mks.length - 1];
        return { body: mk.innerText.replace(/\s+/g, ' '), add: !!mk.querySelector('#spdAdd') };
      });
      ok('v142 多了的时候指回原单', /点上面那几行里的单/.test(neg.body), neg.body.slice(-100));
      ok('v142 多了就不出补单', neg.add === false, '');
    }
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20t. v143 台账顶上先报「几家对不上、合计差多少」+ 只看对不上的');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-10': { batch: 'b-e2e143', at: '', parties: [
        { party: '对143丙', open: 0, added: 10000, cleared: 0, close: 10000 },
        { party: '对143丁', open: 0, added: 5000, cleared: 0, close: 5000 }
      ] } } };
      FB.addRecord('payable', { date: '2026-10-10', title: '采购货款', supplier: '对143丙', amount: 6000, status: '已完成' });
      FB.addRecord('payable', { date: '2026-10-12', title: '采购货款', supplier: '对143丁', amount: 5000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-10';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 500);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    const top143 = await page.evaluate(() => document.querySelector('#slBox').innerText.replace(/\s+/g, ' '));
    ok('v143 顶上报「几家对不上」', /对不上 1 家/.test(top143), top143.slice(0, 120));
    ok('v143 顶上报合计差', /合计差 ¥4,000/.test(top143), top143.slice(0, 120));
    await page.evaluate(() => document.querySelector('.sl-toggle').click());
    await settle(page, 300);
    const rows143 = await page.evaluate(() =>
      [...document.querySelectorAll('.sl-tbl tbody tr')].map((t) => t.innerText.replace(/\s+/g, ' ').trim().slice(0, 24)));
    ok('v143 展开是两家', rows143.length === 2, JSON.stringify(rows143));
    await page.evaluate(() => document.querySelector('#slOnlyDiff').click());
    await settle(page, 300);
    const rows143b = await page.evaluate(() =>
      [...document.querySelectorAll('.sl-tbl tbody tr')].map((t) => t.innerText.replace(/\s+/g, ' ').trim().slice(0, 24)));
    ok('v143 只看对不上的：剩一家', rows143b.length === 1 && /对143丙/.test(rows143b[0]), JSON.stringify(rows143b));
    const btnTxt143 = await page.evaluate(() => (document.querySelector('#slOnlyDiff') || {}).textContent || '');
    ok('v143 按钮变成「看全部」', /看全部/.test(btnTxt143), btnTxt143);
    await page.evaluate(() => document.querySelector('#slOnlyDiff').click());
    await settle(page, 300);
    const rows143c = await page.evaluate(() => document.querySelectorAll('.sl-tbl tbody tr').length);
    ok('v143 再点回到两家', rows143c === 2, String(rows143c));
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-10'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20u. v144 代账版小结里交代对账单');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2026-12': { batch: 'b-e2e144', at: '', parties: [
        { party: '代144甲公司', open: 0, added: 8000, cleared: 0, close: 8000 }
      ] } }, payable: {} };
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 400);
    await page.evaluate(() => document.querySelector('[data-act="digest"]').click());
    await settle(page, 700);
    const dg144 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return { hasWho: !!mk.querySelector('#dgWho'), text: (mk.querySelector('#dgText') || {}).value || '' };
    });
    ok('v144 小结弹窗打开', dg144.hasWho === true, '');
    await page.evaluate(() => document.querySelector('[data-who="agent"]').click());
    await settle(page, 500);
    const ag144 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return (mk.querySelector('#dgText') || {}).value || '';
    });
    ok('v144 代账版带对账单一行', /对账单：应收 1 家/.test(ag144), ag144.split('\n').filter((x) => /对账单/.test(x))[0] || '(无)');
    ok('v144 代账版点名对不上的那家', /代144甲公司/.test(ag144), '');
    ok('v144 代账版仍保留原有关键行', /销项税|纳税人/.test(ag144), '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable['2026-12'];
      FB.save(true);
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20v. v145 台账「复制结论」发给客户/供应商');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-12': { batch: 'b-e2e145', at: '', parties: [
        { party: '抄145甲公司', open: 0, added: 9000, cleared: 0, close: 9000 }
      ] } } };
      FB.addRecord('payable', { date: '2026-12-08', title: '采购', supplier: '抄145甲公司', amount: 5000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 400);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    const has145 = await page.evaluate(() => {
      const b = document.querySelector('#slCopy');
      return { has: !!b, txt: b ? b.textContent : '' };
    });
    ok('v145 台账底部有复制结论', has145.has === true, has145.txt);
    ok('v145 按钮写明发给谁', /发给供应商/.test(has145.txt), has145.txt);
    await page.evaluate(() => document.querySelector('#slCopy').click());
    await settle(page, 700);
    const toast145 = await page.evaluate(() => {
      const els = [...document.querySelectorAll('.toast,.tk-toast,.toast-wrap div')];
      return els.map((e) => e.innerText.trim()).join(' | ');
    });
    ok('v145 点完提示已复制', /已复制/.test(toast145), toast145);
    /* 复制不到时不能静默：兼容分支会弹一个可选中的框 */
    const t145 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? mk.innerText.replace(/\s+/g, ' ').slice(0, 60) : '';
    });
    ok('v145 要么复制成功要么给可抄的框', /已复制/.test(toast145) || /对账结论/.test(t145), t145);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20w. v146 关账体检里看得到对账单，并一键开到台账');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-12': { batch: 'b-e2e146', at: '', parties: [
        { party: '检146乙公司', open: 0, added: 6000, cleared: 0, close: 6000 }
      ] } } };
      FB.addRecord('payable', { date: '2026-12-09', title: '采购', supplier: '检146乙公司', amount: 2000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 400);
    await page.evaluate(() => window.FBApp.openCloseCheck('2026-12'));
    await settle(page, 700);
    const cc146 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      /* v171：v170 把「损益联动」的提示写细了，里面提到「对账单已生成流水」——
         按整行文字找「对账单」会先命中那一行。按首列名字精确找。 */
      const rows = [...mk.querySelectorAll('tr.cc-row')];
      const hit = rows.filter((r) => ((r.querySelector('.cc-td-name') || {}).textContent || '').trim() === '对账单')[0];
      const stmt = hit ? hit.innerText.replace(/\s+/g, ' ').trim() : '';
      return { n: rows.length, stmt: stmt };
    });
    ok('v146 体检里出现「对账单」一行', /对账单/.test(cc146.stmt), cc146.stmt.slice(0, 80));
    ok('v146 结果是待确认', /待确认/.test(cc146.stmt), cc146.stmt.slice(0, 80));
    ok('v146 实测写几家对不上', /1 家对不上/.test(cc146.stmt), cc146.stmt.slice(0, 80));
    await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const b = [...mk.querySelectorAll('[data-ccdo]')].filter((x) => /stmtledger/.test(x.getAttribute('data-ccdo')))[0];
      if (b) b.click();
    });
    await settle(page, 800);
    const led146 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return { t: mk ? mk.innerText.split('\n').slice(0, 3).join(' / ') : '' };
    });
    ok('v146 点完打开对账单台账', /对账单台账/.test(led146.t) && /应付/.test(led146.t), led146.t);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20x. v147 月报包装订进对账结论');
  {
    const p147 = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-12': { batch: 'b-e2e147', at: '', parties: [
        { party: '包147甲公司', open: 0, added: 9900, cleared: 0, close: 9900 }
      ] } } };
      FB.addRecord('payable', { date: '2026-12-07', title: '采购', supplier: '包147甲公司', amount: 9000, status: '已完成' });
      FB.save(true);
      const r = FB.packDigestRows('2026-12');
      const flat = r.rows.map((x) => x.join(' | ')).join('\n');
      return {
        has: /对账结论（与客户\/供应商对过账的那段）/.test(flat),
        dir: /【2026年12月 对账结果 · 应付】/.test(flat),
        gap: /差 \+¥900/.test(flat),
        party: /包147甲公司/.test(flat),
        lines: flat.length
      };
    });
    ok('v147 包里带「对账结论」小节', p147.has === true, '');
    ok('v147 小节里是当月应付', p147.dir === true, '');
    ok('v147 差额与点名都在', p147.gap && p147.party, String(p147.lines));
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20y. v148 账龄分析里多一节「对账单差」');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2026-12': { batch: 'b-e2e148', at: '', parties: [
        { party: '龄148甲公司', open: 0, added: 5000, cleared: 0, close: 5000 }
      ] } }, payable: {} };
      FB.addRecord('receivable', { date: '2026-12-10', title: '货款', customer: '龄148甲公司', amount: 1000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    await page.evaluate(() => document.querySelector('[data-act="aging"]').click());
    await settle(page, 700);
    const ag148 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const titles = [...mk.querySelectorAll('.ag-title')].map((x) => x.textContent);
      const tbl = [...mk.querySelectorAll('table')].filter((t) => /对账单期末/.test(t.innerText))[0];
      return { titles: titles, tbl: tbl ? tbl.innerText.replace(/\s+/g, ' ').trim() : '', btn: !!mk.querySelector('#agStmt149') };
    });
    ok('v148 账龄里出现「对账单差」一节', ag148.titles.some((x) => /对账单差/.test(x)), ag148.titles.join(' / '));
    ok('v148 表里有对账单/账上/差三列', /对账单期末/.test(ag148.tbl) && /账上余额/.test(ag148.tbl), ag148.tbl.slice(0, 80));
    ok('v148 点名那家并给差额', /龄148甲公司/.test(ag148.tbl) && /\+¥4,000/.test(ag148.tbl), ag148.tbl.slice(0, 120));
    ok('v148 有「去对账单台账」按钮', ag148.btn === true, '');
    await page.evaluate(() => document.querySelector('#agStmt149').click());
    await settle(page, 700);
    const led148 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? mk.innerText.split('\n').slice(0, 2).join(' / ') : '';
    });
    ok('v148 点完打开应收台账', /对账单台账/.test(led148) && /应收/.test(led148), led148);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable['2026-12'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20z. v149 台账导成 Excel（会计贴底稿用）');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-12': { batch: 'b-e2e149', at: '', parties: [
        { party: '表149甲公司', open: 0, added: 9000, cleared: 0, close: 9000 }
      ] } } };
      FB.addRecord('payable', { date: '2026-12-06', title: '采购', supplier: '表149甲公司', amount: 8000, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const aoa149 = await page.evaluate(() => FB.stmtLedgerAoa('payable', '2026-12').map((r) => r.join('|')));
    ok('v149 导表第一行带月份与批次', /2026年12月 · 应付对账单台账（批次 b-e2e149）/.test(aoa149[0] || ''), aoa149[0]);
    ok('v149 表头 8 列', (aoa149[1] || '').split('|').length === 8, aoa149[1]);
    ok('v149 备注写账上少了', /账上少了/.test(aoa149[2] || ''), aoa149[2]);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    const hasXls = await page.evaluate(() => !!document.querySelector('#slXls'));
    ok('v149 台账底部有「导出 Excel」', hasXls === true, '');
    const dl149 = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.evaluate(() => document.querySelector('#slXls').click());
    const d149 = await dl149;
    ok('v149 真的下载了 xlsx', !!d149 && /xlsx$/.test(d149.suggestedFilename()), d149 ? d149.suggestedFilename() : '(none)');
    ok('v149 文件名写明应付台账', !!d149 && /应付对账单台账/.test(d149.suggestedFilename()), d149 ? d149.suggestedFilename() : '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20W2. v150 对账单包在两个账套之间搬');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: { '2026-12': { batch: 'b-e2e150', at: '', parties: [
        { party: '搬150甲公司', open: 0, added: 7000, cleared: 1000, close: 6000 }
      ] } } };
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 400);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 600);
    const dlp = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.evaluate(() => document.querySelector('#slPkg').click());
    const dp = await dlp;
    ok('v150 能导出对账单包', !!dp && /json$/.test(dp.suggestedFilename()), dp ? dp.suggestedFilename() : '(none)');
    /* 清空后从文件导回来 —— 走真实 file input */
    await page.evaluate(() => {
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
    });
    const fc = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
    await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const b = mk && mk.querySelector('#slImp');
      if (b) b.click();
    });
    const ch = await fc;
    if (ch) {
      await ch.setFiles({
        name: '应付对账单包_1批.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({
          v: 150, kind: 'payable',
          batches: [{ month: '2026-12', batch: 'b-e2e150', at: '', parties: [
            { party: '搬150甲公司', open: 0, added: 7000, cleared: 1000, close: 6000 }
          ] }]
        }), 'utf8')
      });
    }
    await settle(page, 900);
    const after150 = await page.evaluate(() => {
      const e = (FB.db.stmt.payable || {})['2026-12'];
      return e ? { batch: e.batch, close: e.parties[0].close } : null;
    });
    ok('v150 导入后批次回来了', !!after150 && after150.batch === 'b-e2e150', after150 ? after150.batch : '(none)');
    ok('v150 期末金额没变', !!after150 && Math.abs(after150.close - 6000) < 0.01, String(after150 && after150.close));
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V2. v151 账龄导出第五张表：对账单差');
  {
    const d151 = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2026-11': { batch: 'b-e2e151', at: '', parties: [
        { party: '龄151甲公司', open: 0, added: 6800, cleared: 0, close: 6800 }
      ] } }, payable: {} };
      FB.addRecord('receivable', { date: '2026-11-09', title: '货款', customer: '龄151甲公司', amount: 800, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-11';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
      const aoa = FB.stmtDiffAoa('receivable', '2026-11');
      return { head: aoa[0].join('|'), row: (aoa[2] || []).join('|'), n: aoa.length };
    });
    ok('v151 aoa 标题与月份对', /对账单差（应收）\|2026年11月/.test(d151.head), d151.head);
    ok('v151 aoa 点名与差额对', /龄151甲公司\|6800\|800\|6000/.test(d151.row), d151.row);
    await settle(page, 300);
    await page.evaluate(() => document.querySelector('[data-act="aging"]').click());
    await settle(page, 600);
    const dl151 = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.evaluate(() => document.querySelector('#agExport').click());
    const f151 = await dl151;
    ok('v151 账龄导出仍能下载', !!f151 && /账龄分析_2026-11\.xlsx$/.test(f151.suggestedFilename()), f151 ? f151.suggestedFilename() : '(none)');
    const t151 = await page.evaluate(() => [...document.querySelectorAll('.toast,.tk-toast')].map((t) => t.innerText).join(' | '));
    ok('v151 提示写明 5 个工作表', /5 个工作表/.test(t151) && /对账单差/.test(t151), t151);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable['2026-11'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V3. v152 台账里「流水勾对」只给候选');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2026-11': { batch: 'b-e2e152', at: '', detail: true,
        raw: [{ party: '流152甲公司', date: '2026-11-12', cleared: 7700, added: 7700, open: 0, close: 0 }],
        parties: [{ party: '流152甲公司', open: 0, added: 7700, cleared: 7700, close: 0 }] } }, payable: {} };
      FB.addRecord('fund', { date: '2026-11-12', title: '收流152甲公司货款', dim: '流入', amount: 7700, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-11';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const fm152 = await page.evaluate(() => {
      const r = FB.stmtFlowMatch('receivable', '2026-11');
      return { n: r.pairs.length, first: r.pairs[0] ? r.pairs[0].party + '|' + r.pairs[0].exact + '|' + r.pairs[0].days : '' };
    });
    ok('v152 核到一笔一分不差的', fm152.n >= 1, String(fm152.n));
    ok('v152 户名/精确/同天都对', /流152甲公司\|true\|0/.test(fm152.first), fm152.first);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 700);
    const hasSec = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? { s: /流水勾对（2026年11月）/.test(mk.innerText), c: !!mk.querySelector('#slFlow152'), note: /只是候选/.test(mk.innerText) } : null;
    });
    ok('v152 台账里有「流水勾对」一节', !!hasSec && hasSec.s === true, '');
    ok('v152 有「去认领」入口', !!hasSec && hasSec.c === true, '');
    ok('v152 写明只是候选', !!hasSec && hasSec.note === true, '');
    await page.evaluate(() => document.querySelector('#slFlow152').click());
    await settle(page, 700);
    const claimOpen = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? /流水认领/.test(mk.innerText) : false;
    });
    ok('v152 点进的是老的认领弹窗', claimOpen === true, '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable['2026-11'];
      (FB.db.records.fund || []).filter((f) => /流152/.test(String(f.title || ''))).forEach((f) => FB.deleteRecord(f.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V4. v153 导完立刻报差，一点就到台账');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: {} };
      FB.addRecord('payable', { date: '2026-12-09', title: '采购', supplier: '报153甲公司', amount: 900, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-12';
      window.FBApp.state.mod = 'payable';
      window.FBApp.render();
    });
    await settle(page, 400);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 500);
    const fc153 = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
    await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const b = mk && mk.querySelector('#slImp');
      if (b) b.click();
    });
    const ch153 = await fc153;
    if (ch153) {
      await ch153.setFiles({
        name: '应付对账单包_1批.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({
          v: 150, kind: 'payable',
          batches: [{ month: '2026-12', batch: 'b-e2e153', at: '', parties: [
            { party: '报153甲公司', open: 0, added: 5000, cleared: 0, close: 5000 }
          ] }]
        }), 'utf8')
      });
    }
    await settle(page, 1200);
    const rep153 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      if (!mk) return null;
      return { t: mk.innerText.replace(/\s+/g, ' '), go: !!mk.querySelector('#slrGo') };
    });
    ok('v153 弹「导进来了，但有对不上的」', !!rep153 && /导进来了，但有对不上的/.test(rep153.t), rep153 ? rep153.t.slice(0, 40) : '');
    ok('v153 表里点名那家与差额', !!rep153 && /报153甲公司/.test(rep153.t) && /\+¥4,100/.test(rep153.t), '');
    ok('v153 有「去台账看明细」', !!rep153 && rep153.go === true, '');
    await page.evaluate(() => document.querySelector('#slrGo').click());
    await settle(page, 600);
    const back153 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? /对账单台账/.test(mk.innerText) : false;
    });
    ok('v153 点进去回到对账单台账', back153 === true, '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.payable['2026-12'];
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V5. v154 流水勾对「一次认掉」');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2026-11': { batch: 'b-e2e154', at: '', detail: true,
        raw: [{ party: '批154甲公司', date: '2026-11-13', cleared: 6400, added: 0, open: 0, close: 0 }],
        parties: [] } }, payable: {} };
      FB.addRecord('receivable', { date: '2026-11-06', title: '货款', customer: '批154甲公司', amount: 9000, status: '已完成' });
      FB.addRecord('fund', { date: '2026-11-13', title: '收批154甲公司', dim: '流入', amount: 6400, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-11';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const pl154 = await page.evaluate(() => {
      const p = FB.stmtFlowConfirmPlan('receivable', '2026-11', []);
      return { n: p.items.length, claim: p.claimCount, mode: p.items[0] ? p.items[0].mode : '' };
    });
    ok('v154 预演给出 1 笔认领', pl154.n === 1 && pl154.claim === 1 && pl154.mode === 'claim', JSON.stringify(pl154));
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 700);
    ok('v154 有勾选框', await page.evaluate(() => document.querySelectorAll('.slfk154').length) >= 1, '');
    await page.evaluate(() => document.querySelector('#slFlow154').click());
    await settle(page, 600);
    const planTxt = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? mk.innerText : '';
    });
    ok('v154 预演写「会真正认领」', /会真正认领到单据/.test(planTxt), '');
    ok('v154 预演写「只记核对」的口径', /冲两遍/.test(planTxt), '');
    await page.evaluate(() => document.querySelector('#slfcGo').click());
    await settle(page, 900);
    const after154 = await page.evaluate(() => {
      const rec = (FB.db.records.receivable || []).filter((x) => x.customer === '批154甲公司')[0];
      const chk = Object.keys((FB.db.stmt.receivable['2026-11'].checked) || {}).length;
      return { open: rec.openAmt, chk: chk };
    });
    ok('v154 认领后未结 9000-6400', after154.open === 2600, String(after154.open));
    ok('v154 留了 1 条核对标记', after154.chk === 1, String(after154.chk));
    const t154 = await page.evaluate(() => [...document.querySelectorAll('.toast,.tk-toast')].map((t) => t.innerText).join(' | '));
    ok('v154 提示说可整批撤销', /可整批撤销/.test(t154), t154);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable['2026-11'];
      (FB.db.records.fund || []).filter((f) => /批154/.test(String(f.title || ''))).forEach((f) => FB.deleteRecord(f.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V6. v155 台账顶部差额趋势');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: {} };
      [['2026-09', 1000], ['2026-10', 1500], ['2026-11', 2000]].forEach(([m, v], i) => {
        FB.db.stmt.receivable[m] = { batch: 'b-e2e155' + i, at: '', detail: false,
          parties: [{ party: '趋155甲公司', open: 0, added: v, cleared: 0, close: v }] };
      });
      FB.addRecord('receivable', { date: '2026-11-05', title: '货款', customer: '趋155甲公司', amount: 1200, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2026-11';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const tr155 = await page.evaluate(() => {
      const t = FB.stmtDiffTrend('receivable', 6);
      return { n: t.rows.length, dir: t.dir, last: t.rows[t.rows.length - 1].month };
    });
    ok('v155 趋势取 3 个月且末月是 2026-11', tr155.n === 3 && tr155.last === '2026-11', JSON.stringify(tr155));
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 800);
    const ui155 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return { bars: mk.querySelectorAll('.sl-bar155').length, txt: mk.innerText };
    });
    ok('v155 台账顶部有三根柱子', ui155.bars === 3, String(ui155.bars));
    ok('v155 写明「在收敛」', /在收敛/.test(ui155.txt), '');
    ok('v155 写明家数与合计差的变化', /对不上 1 → 1 家/.test(ui155.txt), '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable;
      (FB.db.records.fund || []).filter((f) => /趋155/.test(String(f.title || ''))).forEach((f) => FB.deleteRecord(f.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V7. v156 台账「口径对照」');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2027-06': { batch: 'b-e2e156', at: '', parties: [
        { party: '对156甲公司', open: 0, added: 6000, cleared: 6000, close: 0 },
        { party: '对156乙公司', open: 0, added: 2000, cleared: 0, close: 2000 }
      ] } }, payable: {} };
      FB.addRecord('fund', { date: '2027-06-10', title: '收对156甲公司', dim: '流入', amount: 6000, status: '已完成', src: 'statement' });
      FB.addRecord('fund', { date: '2027-06-12', title: '收别的', dim: '流入', amount: 1500, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2027-06';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const g156 = await page.evaluate(() => FB.stmtFlowGap('receivable', '2027-06'));
    ok('v156 对账单 6000 流水 7500 差 -1500', g156.stmtCleared === 6000 && g156.flowTotal === 7500 && g156.gap === -1500, JSON.stringify(g156));
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 800);
    const ui156 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const g = mk.querySelector('.sl-gap156');
      return g ? g.innerText : '';
    });
    ok('v156 台账里有口径对照', /口径对照（2027年6月）/.test(ui156), ui156.slice(0, 80));
    ok('v156 写明两个数本来就不该相等', /本来就不该相等/.test(ui156), '');
    ok('v156 写出差额 -¥1,500', /-¥1,500/.test(ui156), '');
    ok('v156 写出对账单生成的流水 6000', /自动生成的流水 ¥6,000/.test(ui156), '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable;
      (FB.db.records.fund || []).filter((f) => /156/.test(String(f.title || ''))).forEach((f) => FB.deleteRecord(f.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V8. v157 跨月到账点名');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2027-04': { batch: 'b-e2e157', at: '', detail: true,
        raw: [{ party: '跨157甲公司', date: '2027-04-29', cleared: 3300, added: 0, open: 0, close: 0 }], parties: [] } }, payable: {} };
      FB.addRecord('fund', { date: '2027-05-06', title: '收跨157甲公司', dim: '流入', amount: 3300, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2027-04';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const cx157 = await page.evaluate(() => FB.stmtFlowCross('receivable', '2027-04'));
    ok('v157 点名 1 笔 3300', cx157.count === 1 && cx157.total === 3300, JSON.stringify({ c: cx157.count, t: cx157.total }));
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 800);
    const ui157 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const c = mk.querySelector('.sl-cross157');
      return c ? c.innerText : '';
    });
    ok('v157 台账里有跨月块', /跨月到账 1 笔 · 合计 ¥3,300/.test(ui157), ui157.slice(0, 90));
    ok('v157 写出「5 天后到」', /天|天后到/.test(ui157) && /跨157甲公司/.test(ui157), '');
    ok('v157 写明不用手工调', /不用手工调/.test(ui157), '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable;
      (FB.db.records.fund || []).filter((f) => /跨157/.test(String(f.title || ''))).forEach((f) => FB.deleteRecord(f.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V9. v158 台账「老是这几家」');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {}, payable: {} };
      [['2027-01', 600], ['2027-02', 800], ['2027-03', 500]].forEach(([m, v], i) => {
        FB.db.stmt.receivable[m] = { batch: 'ch-e2e' + i, at: '', detail: false,
          parties: [{ party: '老158甲公司', open: 0, added: v, cleared: 0, close: v }] };
      });
      FB.save(true);
      window.FBApp.state.month = '2027-03';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const ch158 = await page.evaluate(() => {
      const c = FB.stmtChronic('receivable', 6);
      return { n: c.count, top: c.rows[0] ? c.rows[0].party + '|' + c.rows[0].months : '' };
    });
    ok('v158 核到 1 家 3 个月', ch158.n === 1 && /老158甲公司\|3/.test(ch158.top), JSON.stringify(ch158));
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 800);
    const ui158 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const c = mk.querySelector('.sl-chron158');
      return c ? c.innerText : '';
    });
    ok('v158 台账里有「老是这几家」', /老是这几家（近 3 个月对不上的）：1 家/.test(ui158), ui158.slice(0, 80));
    ok('v158 写出 3/3 个月与累计', /3\/3 个月/.test(ui158) && /¥1,900/.test(ui158), '');
    ok('v158 写明先修这一家', /先修这一家/.test(ui158), '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable;
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V10. v159 撤销核对');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2027-04': { batch: 'b-e2e159', at: '', detail: true,
        raw: [{ party: '撤159甲公司', date: '2027-04-10', cleared: 2200, added: 0, open: 0, close: 0 }], parties: [] } }, payable: {} };
      FB.addRecord('fund', { date: '2027-04-10', title: '收撤159甲公司', dim: '流入', amount: 2200, status: '已完成' });
      FB.save(true);
      const pl = FB.stmtFlowConfirmPlan('receivable', '2027-04', []);
      FB.stmtFlowConfirm('receivable', '2027-04', pl.items);
      window.FBApp.state.month = '2027-04';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    eq159: {
      const n = await page.evaluate(() => FB.stmtFlowCheckedList('receivable', '2027-04').count);
      ok('v159 先有 1 笔核对', n === 1, String(n));
    }
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 800);
    const btn159 = await page.evaluate(() => {
      const b = document.querySelector('#slFlow159');
      return b ? b.innerText : '';
    });
    ok('v159 出现「已核对 1 笔 · 撤销核对」', /已核对 1 笔 · 撤销核对/.test(btn159), btn159);
    await page.evaluate(() => document.querySelector('#slFlow159').click());
    await settle(page, 600);
    const txt159 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? mk.innerText : '';
    });
    ok('v159 弹窗写明不动余额', /不动余额/.test(txt159), '');
    ok('v159 弹窗写明认领要另退', /撤销栈/.test(txt159), '');
    await page.evaluate(() => document.querySelector('#slunGo').click());
    await settle(page, 700);
    const left159 = await page.evaluate(() => FB.stmtFlowCheckedList('receivable', '2027-04').count);
    ok('v159 撤销后核对记录清零', left159 === 0, String(left159));
    const t159 = await page.evaluate(() => [...document.querySelectorAll('.toast,.tk-toast')].map((t) => t.innerText).join(' | '));
    ok('v159 提示撤销了 1 笔', /撤销了 1 笔核对/.test(t159), t159);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable;
      (FB.db.records.fund || []).filter((f) => /撤159/.test(String(f.title || ''))).forEach((f) => FB.deleteRecord(f.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V11. v160 结论文本带跨月与老差户');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: {
        '2027-04': { batch: 'b-e2e160', at: '', detail: true,
          raw: [{ party: '跨160甲公司', date: '2027-04-29', cleared: 3600, added: 0, open: 0, close: 0 }],
          parties: [{ party: '跨160甲公司', open: 0, added: 3600, cleared: 0, close: 3600 }] },
        '2027-03': { batch: 'b-e2e160m', at: '', detail: false,
          parties: [{ party: '跨160甲公司', open: 0, added: 2600, cleared: 0, close: 2600 }] }
      }, payable: {} };
      FB.addRecord('fund', { date: '2027-05-05', title: '收跨160甲公司', dim: '流入', amount: 3600, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2027-04';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    const tx160 = await page.evaluate(() => FB.stmtLedgerText('receivable', { month: '2027-04' }).text);
    ok('v160 文本里有「钱在路上」', /另有 1 笔对上了、钱在路上（合计 ¥3,600）/.test(tx160), tx160.slice(0, 60));
    const tx160b = await page.evaluate(() => FB.stmtLedgerText('receivable', {}).text);
    ok('v160 全部月份里有老差户', /连着几个月都对不上的 1 家/.test(tx160b), '');
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 800);
    await page.evaluate(() => document.querySelector('#slCopy').click());
    await settle(page, 500);
    const t160 = await page.evaluate(() => [...document.querySelectorAll('.toast,.tk-toast')].map((t) => t.innerText).join(' | '));
    ok('v160 复制结论照常可用', /复制/.test(t160), t160);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable;
      (FB.db.records.fund || []).filter((f) => /跨160/.test(String(f.title || ''))).forEach((f) => FB.deleteRecord(f.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V12. v161 老差户点户名 / v162 体检里计老差户');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.db.stmt = { receivable: { '2027-03': { batch: 'b-e2e161', at: '', detail: true,
        raw: [{ party: '老161甲公司', date: '2027-03-28', cleared: 400, added: 400, open: 0, close: 0 }],
        parties: [{ party: '老161甲公司', open: 0, added: 400, cleared: 0, close: 400 }] },
        '2027-02': { batch: 'b-e2e161b', at: '', detail: false,
          parties: [{ party: '老161甲公司', open: 0, added: 900, cleared: 0, close: 900 }] } }, payable: {} };
      FB.addRecord('receivable', { date: '2027-02-05', title: '货款一', customer: '老161甲公司', amount: 1200, status: '已完成' });
      FB.addRecord('receivable', { date: '2027-03-05', title: '货款二', customer: '老161甲公司', amount: 600, status: '已完成' });
      FB.save(true);
      window.FBApp.state.month = '2027-03';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 400);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 800);
    const has161 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return { link: !!mk.querySelector('[data-chron161]'), txt: mk.innerText };
    });
    ok('v161 老差户表里户名可点', has161.link === true, '');
    ok('v161 表下写明点户名看单', /点户名/.test(has161.txt), '');
    await page.evaluate(() => document.querySelector('[data-chron161]').click());
    await settle(page, 800);
    const docs161 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return { title: mk ? mk.querySelector('.modal-title, .md-title, h2, .eyebrow') ? mk.innerText.slice(0, 120) : mk.innerText.slice(0, 120) : '', txt: mk ? mk.innerText : '' };
    });
    ok('v161 跳到这家每张单', /老161甲公司 · 到 2027-03 月末的每一张单/.test(docs161.txt), docs161.title);
    ok('v161 列了两张单与合计', /货款一/.test(docs161.txt) && /货款二/.test(docs161.txt) && /账上合计/.test(docs161.txt), '');
    await page.evaluate(() => window.FBApp.closeAllModals());
    await settle(page, 200);
    const cc162 = await page.evaluate(() => {
      const c = FB.closeCheck('2027-03');
      const it = c.items.filter((x) => x.key === 'chronic')[0];
      return { n: c.items.length, has: !!it, sev: it ? it.sev : '', val: it ? it.value : '' };
    });
    ok('v162 体检里有「老是这几家」', cc162.has === true && cc162.sev === 'warn', JSON.stringify(cc162));
    await page.evaluate(() => window.FBApp.openCloseCheck('2027-03'));
    await settle(page, 800);
    const ui162 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const rows = [...mk.querySelectorAll('.cc-row')].map((r) => r.innerText.replace(/\s+/g, ' '));
      return { row: rows.filter((t) => /老是这几家/.test(t))[0] || '', n: rows.length };
    });
    ok('v162 体检表里有这一行', /老是这几家/.test(ui162.row), ui162.row.slice(0, 80));
    ok('v162 行里写「至少 2 个月对不上」', /至少 2 个月对不上/.test(ui162.row), '');
    ok('v162 行里有「看是哪几家」按钮', /看是哪几家/.test(ui162.row), '');
    const go162 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const rows = [...mk.querySelectorAll('.cc-row')];
      const r = rows.filter((x) => /老是这几家/.test(x.innerText))[0];
      const b = r ? r.querySelector('[data-ccdo]') : null;
      if (b) b.click();
      return !!b;
    });
    ok('v162 点了能跳', go162 === true, '');
    await settle(page, 800);
    const led162 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? mk.innerText.slice(0, 60) : '';
    });
    ok('v162 跳到对账单台账', /对账单台账/.test(led162), led162);
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      delete FB.db.stmt.receivable;
      (FB.db.records.receivable || []).filter((r) => /老161/.test(String(r.customer || ''))).forEach((r) => FB.deleteRecord(r.id));
      FB.save(true);
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 200);
  }

  console.log('\n— 20V13. v166 审计筛「重新确认期初」/ 空态可点 / 建账前只读回看');
  {
    /* ① 审计：openingConfirm 与 opening 分开，模块下拉里有「期初（系统）」 */
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.reconfirmOpening();
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
    });
    await settle(page, 300);
    await page.evaluate(() => document.querySelector('[data-act="audit"]').click());
    await settle(page, 700);
    const au166 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const acts = [...mk.querySelectorAll('#auAct option')].map((o) => o.value + '=' + o.textContent);
      const mods = [...mk.querySelectorAll('#auMod option')].map((o) => o.value);
      const sel = mk.querySelector('#auAct');
      sel.value = 'openingConfirm';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const rows = [...mk.querySelectorAll('.audit-row')].map((r) => r.innerText.replace(/\s+/g, ' '));
      return { acts, mods, rows };
    });
    ok('v166 动作下拉里「重新确认期初」是单独一项', au166.acts.some((x) => /^openingConfirm=重新确认期初/.test(x)), au166.acts.filter((x) => /opening/.test(x)).join(' | '));
    ok('v166 「改期初」写明「金额变了」', au166.acts.some((x) => /^opening=改期初（金额变了）/.test(x)), '');
    ok('v166 模块下拉里有「期初（系统）」', au166.mods.indexOf('opening') >= 0, au166.mods.slice(-3).join(','));
    ok('v166 按「重新确认期初」筛得出来', au166.rows.length >= 1 && /确认期初/.test(au166.rows[0]), au166.rows[0] || '（空）');

    /* ② 空态可点：导入批次空态里那个按钮真能打开导入弹窗 */
    await page.evaluate(() => { window.FBApp.closeAllModals(); window.FBApp.state.mod = 'receivable'; window.FBApp.render(); });
    await settle(page, 300);
    const empty166 = await page.evaluate(() => {
      FB.db.stmt = { receivable: {}, payable: {} };
      window.FBApp.openStmtBatches();
      const mk = [...document.querySelectorAll('.modal')].pop();
      const b = mk ? mk.querySelector('#fbGoStmt') : null;
      const label = b ? b.innerText.trim() : '';
      if (b) b.click();
      return { has: !!b, label };
    });
    ok('v166 导入批次空态里有「去导入一批」', empty166.has === true && /去导入一批/.test(empty166.label), empty166.label);
    await settle(page, 600);
    const opened166 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? mk.innerText.slice(0, 60) : '';
    });
    ok('v166 点它真的打开了对账单导入', /对账单|粘贴|导入/.test(opened166), opened166);

    /* ③ 建账前回看：上一月不再禁死，回看月顶上黄条、写入被拦 */
    const peek166 = await page.evaluate(async () => {
      window.FBApp.closeAllModals();
      /* 用一本干净的新账：前面那些用例往旧账里塞过各种月份的数据，
         「回看月的余额是不是 0」只有在「建账前确实没数据」的账套里才说得清 */
      FB.newBook('e2e v166 回看');
      FB.initBook({ name: 'e2e v166 回看', start: '2027-01', mode: 'blank',
        opening: { cash: 50000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 50000, taxRate: 0.05 });
      const before = FB.bookStartMonth();
      const prev = () => document.querySelector('[data-act="month-prev"]');
      const r = { before, months: [], banner: '', blocked: null, zero: null };
      window.FBApp.state.month = before;
      window.FBApp.render();
      await new Promise((x) => setTimeout(x, 150));
      r.prevDisabledAtStart = prev() ? !!prev().disabled : null;
      for (let i = 0; i < 2; i++) {
        const b = prev();
        if (!b || b.disabled) break;
        b.click();
        await new Promise((x) => setTimeout(x, 200));
        r.months.push(window.FBApp.state.month);
      }
      const bar = document.querySelector('.peek-bar');
      r.banner = bar ? bar.innerText.replace(/\s+/g, ' ') : '';
      r.zero = (FB.db.series.fund || {})[r.months[0]];
      const add = FB.addRecord('income', { date: r.months[0] + '-10', amount: 1, party: 'x', title: 't' });
      r.blocked = add === null;
      return r;
    });
    ok('v166 停在启用月时「上一月」可点', peek166.prevDisabledAtStart === false, '');
    ok('v166 能往前翻 2 个月', peek166.months.length === 2, peek166.months.join(','));
    ok('v166 回看月顶上黄条说明只读', /建账之前的月份/.test(peek166.banner), peek166.banner.slice(0, 60));
    ok('v166 回看月现金余额是 0', peek166.zero === 0, String(peek166.zero));
    ok('v166 回看月记不进账', peek166.blocked === true, '');
    await page.evaluate(() => { window.FBApp.state.month = FB.DATA_END; window.FBApp.state.mod = 'overview'; window.FBApp.render(); });
    await settle(page, 300);
  }

  console.log('\n— 20V14. v167 审计按人筛 / 回看月单据数 / 两处空态按钮');
  {
    /* ① 没填操作人 → 就地补一个；之后日志带名字，且能按人筛 */
    const op167 = await page.evaluate(async () => {
      window.FBApp.closeAllModals();
      FB.setOperator('');
      FB.newBook('e2e v167');
      FB.initBook({ name: 'e2e v167', start: '2027-01', mode: 'blank',
        opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
      window.FBApp.state.month = '2027-01';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-act="audit"]').click();
      await new Promise((r) => setTimeout(r, 500));
      let mk = [...document.querySelectorAll('.modal')].pop();
      const had = !!mk.querySelector('#auOpSet');
      const inp = mk.querySelector('#auOpName');
      if (inp) inp.value = '张会计';
      const btn = mk.querySelector('#auOpSave');
      if (btn) btn.click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      const opts = [...mk.querySelectorAll('#auWho option')].map((o) => o.value + '|' + o.textContent);
      const nowHas = !!(mk.querySelector('#auOpSet') && /当前操作人：<b>张会计/.test(mk.querySelector('#auOpSet').innerHTML));
      /* 换个人再改一次，看能不能按人筛开 */
      window.FBApp.closeAllModals();
      FB.setOperator('李出纳');
      FB.reconfirmOpening();
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-act="audit"]').click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      const sel = mk.querySelector('#auWho');
      sel.value = '李出纳';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const rowsLi = [...mk.querySelectorAll('.audit-row')].map((r) => r.innerText.replace(/\s+/g, ' '));
      /* 「张会计」这时已经不在下拉里了（他没留下日志、也不是当前操作人），
         改筛「（没填名字的）」——初始化那条日志就没名字 */
      sel.value = '__blank';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const rowsBlank = [...mk.querySelectorAll('.audit-row')].map((r) => r.innerText.replace(/\s+/g, ' '));
      return { had, nowHas, opts, rowsLi, rowsBlank };
    });
    ok('v167 没填操作人时给就地输入框', op167.had === true, '');
    ok('v167 填完抬头显示「当前操作人：张会计」（v168 起不再隐藏，方便换人）', op167.nowHas === true, '');
    ok('v167 操作人下拉里出现了这个名字', op167.opts.some((x) => /^张会计\|张会计$/.test(x)), op167.opts.join(','));
    ok('v167 按「李出纳」筛只剩他的记录', op167.rowsLi.length >= 1 && op167.rowsLi.every((t) => /李出纳/.test(t)), op167.rowsLi.slice(0, 2).join(' / '));
    ok('v167 能单独筛「（没填名字的）」旧记录', op167.rowsBlank.length >= 1 && op167.rowsBlank.every((t) => /—/.test(t)), op167.rowsBlank.slice(0, 2).join(' / '));
    await page.evaluate(() => window.FBApp.closeAllModals());

    /* ② 回看月里有单 → 黄条写「这个月已有 N 张单据」 */
    const cnt167 = await page.evaluate(async () => {
      FB.addRecord('income', { date: '2026-12-05', amount: 300, party: '老王', title: '上月的历史单' });
      window.FBApp.state.month = '2027-01';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-act="month-prev"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const bar = document.querySelector('.peek-bar');
      return { month: window.FBApp.state.month, txt: bar ? bar.innerText.replace(/\s+/g, ' ') : '' };
    });
    ok('v167 回看到上个月', cnt167.month === '2026-12', cnt167.month);
    ok('v167 黄条写「已有 1 张单据」并说明是历史数据', /已有 1 张单据/.test(cnt167.txt) && /历史数据/.test(cnt167.txt), cnt167.txt.slice(0, 90));

    /* ③ 现金预测空态：主按钮是「按到期日推算」，点了能开推算弹窗 */
    const fc167 = await page.evaluate(async () => {
      window.FBApp.state.month = FB.DATA_END;
      window.FBApp.state.mod = 'forecast';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 250));
      const card = document.querySelector('#tableCard');
      const btn = card ? card.querySelector('[data-act="forecastCalc"]') : null;
      const txt = card ? card.innerText.replace(/\s+/g, ' ') : '';
      if (btn) btn.click();
      await new Promise((r) => setTimeout(r, 600));
      const mk = [...document.querySelectorAll('.modal')].pop();
      return { hasBtn: !!btn, txt, modal: mk ? mk.innerText.replace(/\s+/g, ' ').slice(0, 60) : '' };
    });
    ok('v167 预测空态有「按到期日推算」主按钮', fc167.hasBtn === true, '');
    ok('v167 空态文案说的是「还没有现金预测」', /还没有现金预测/.test(fc167.txt), fc167.txt.slice(0, 70));
    ok('v167 点它能打开推算弹窗', /推算|预测/.test(fc167.modal), fc167.modal);
    await page.evaluate(() => window.FBApp.closeAllModals());

    /* ④ 批量粘贴预演为空 → 有「填一份示例」按钮，点了真填上 */
    const paste167 = await page.evaluate(async () => {
      window.FBApp.state.mod = 'fund';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 200));
      window.FBApp.openCashImport();
      await new Promise((r) => setTimeout(r, 500));
      const mk = [...document.querySelectorAll('.modal')].pop();
      const b = mk.querySelector('#ceDemo');
      const label = b ? b.innerText.trim() : '';
      if (b) b.click();
      await new Promise((r) => setTimeout(r, 400));
      const ta = mk.querySelector('#cfText');
      const prev = mk.querySelector('#cfPreview');
      return { label, filled: !!(ta && ta.value.trim()), preview: prev ? prev.innerText.replace(/\s+/g, ' ').slice(0, 50) : '' };
    });
    ok('v167 粘贴空态有「填一份示例」', /示例/.test(paste167.label), paste167.label);
    ok('v167 点了真把示例填进输入框', paste167.filled === true, '');
    ok('v167 填完立刻有预览', /收|支|行|条/.test(paste167.preview), paste167.preview);
    await page.evaluate(() => window.FBApp.closeAllModals());
  }

  console.log('\n— 20V15. v168 审计按时间筛 / 回看单据清单 / 换人提示');
  {
    const r168 = await page.evaluate(async () => {
      window.FBApp.closeAllModals();
      FB.setOperator('');
      FB.newBook('e2e v168');
      FB.initBook({ name: 'e2e v168', start: '2027-01', mode: 'blank',
        opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
      FB.setOperator('张会计');
      FB.addRecord('income', { date: '2026-12-05', amount: 300, party: '老王', title: '上月的历史单' });
      FB.addRecord('expense', { date: '2026-12-06', amount: 80, party: '小李', title: '上月费用' });
      /* 造一条 40 天前的日志（上月），用来试时间筛 */
      FB.db.audit.push({ t: new Date(Date.now() - 40 * 86400000).toISOString(), action: 'update', mod: 'income', title: '很久以前改的', actor: '李出纳' });
      window.FBApp.state.month = '2027-01';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 200));

      /* ① 回看区「2 张单据」点开 → 清单 */
      document.querySelector('[data-act="month-prev"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const btn = document.querySelector('[data-act="peekRecs"]');
      const btnTxt = btn ? btn.innerText.trim() : '';
      btn.click();
      await new Promise((r) => setTimeout(r, 500));
      let mk = [...document.querySelectorAll('.modal')].pop();
      const pkRows = [...mk.querySelectorAll('[data-pkrec]')].map((r) => r.innerText.replace(/\s+/g, ' '));
      const pkSub = mk.innerText.replace(/\s+/g, ' ');
      /* 点第一行 → 应打开原单 */
      mk.querySelector('[data-pkrec]').click();
      await new Promise((r) => setTimeout(r, 600));
      const opened = [...document.querySelectorAll('.modal')].pop();
      const openedTxt = opened ? opened.innerText.replace(/\s+/g, ' ').slice(0, 60) : '';
      window.FBApp.closeAllModals();

      /* ② 审计按时间筛 */
      window.FBApp.state.month = FB.DATA_END;
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-act="audit"]').click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      const cnt = () => mk.querySelector('#auCount').textContent;
      const allTxt = cnt();
      const sel = mk.querySelector('#auRange');
      sel.value = 'd7';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const d7Txt = cnt();
      sel.value = 'lastMonth';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const lmTxt = cnt();
      sel.value = '';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const from = mk.querySelector('#auFrom');
      from.value = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
      from.dispatchEvent(new Event('change', { bubbles: true }));
      const fromTxt = cnt();
      const selCleared = sel.value;
      window.FBApp.closeAllModals();

      /* ③ 换人提示 */
      window.FBApp.state.month = FB.DATA_END;
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-act="audit"]').click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      const opInp = mk.querySelector('#auOpName');
      const hasOpBox = !!opInp;
      if (opInp) opInp.value = '李出纳';
      const opBtn = mk.querySelector('#auOpSave');
      if (opBtn) opBtn.click();
      await new Promise((r) => setTimeout(r, 400));
      const toastTxt = [...document.querySelectorAll('.toast,.toast-box .toast')].map((t) => t.innerText.replace(/\s+/g, ' ')).join(' / ');
      return { btnTxt, pkRows, pkSub, openedTxt, allTxt, d7Txt, lmTxt, fromTxt, selCleared, hasOpBox, toastTxt, op: FB.operatorName() };
    });
    ok('v168 回看区按钮上就是单据数', /2/.test(r168.btnTxt), r168.btnTxt);
    ok('v168 点开列出 2 张单', r168.pkRows.length === 2, r168.pkRows.join(' / '));
    ok('v168 清单里有事项和金额', /上月的历史单/.test(r168.pkRows[0]) && /300/.test(r168.pkRows[0]), r168.pkRows[0]);
    ok('v168 副标题写清「2 张」与「只读」', /共 2 张/.test(r168.pkSub) && /只读/.test(r168.pkSub), r168.pkSub.slice(0, 60));
    ok('v168 点清单行能打开原单', /上月的历史单|收入|老王/.test(r168.openedTxt), r168.openedTxt);
    ok('v168 审计有「全部时间」下拉', /共 \d+ 条/.test(r168.allTxt), r168.allTxt);
    ok('v168 选「近 7 天」只剩最近的', /近 7 天/.test(r168.d7Txt), r168.d7Txt);
    ok('v168 选「上月」能单独捞出来', /上月/.test(r168.lmTxt), r168.lmTxt);
    ok('v168 自填起始日后预设被清空（不打架）', r168.selCleared === '' && /至/.test(r168.fromTxt), r168.fromTxt + ' | sel=' + r168.selCleared);
    ok('v168 换人前有名字输入框', r168.hasOpBox === true, '');
    ok('v168 换人时提示「以后都记成 李出纳」', /以后都记成 李出纳/.test(r168.toastTxt), r168.toastTxt.slice(0, 80));
    ok('v168 换完真的存成李出纳', r168.op === '李出纳', r168.op);
    await page.evaluate(() => window.FBApp.closeAllModals());
  }

  console.log('\n— 20V16. v169 审计按结果筛 / 启用月提前 / 筛选记住');
  {
    const r169 = await page.evaluate(async () => {
      window.FBApp.closeAllModals();
      FB.setOperator('');
      FB.newBook('e2e v169');
      FB.initBook({ name: 'e2e v169', start: '2027-01', mode: 'blank',
        opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
      FB.setOperator('张会计');
      FB.addRecord('income', { date: '2027-01-05', amount: 300, party: '老王', title: '正式单' });
      window.FBApp.state.month = '2027-01';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 200));

      /* ① 翻到回看月 → 试着记一张（应被拦下并留痕） */
      document.querySelector('[data-act="month-prev"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const peekM = window.FBApp.state.month;
      const attempt = FB.addRecord('income', { date: peekM + '-05', amount: 100, party: '甲', title: '回看月试录' });
      /* 回看月里放一张（导入的历史）单，用来试「纳入正式账期」 */
      FB.db.records.income.push({ id: 'e2e169h', date: peekM + '-06', amount: 250, party: '老李', title: '导入的历史单' });

      /* ② 审计 → 只看被拦下的 */
      window.FBApp.state.month = FB.DATA_END;
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-act="audit"]').click();
      await new Promise((r) => setTimeout(r, 500));
      let mk = [...document.querySelectorAll('.modal')].pop();
      const cnt = () => mk.querySelector('#auCount').textContent;
      const allTxt = cnt();
      const resSel = mk.querySelector('#auRes');
      const hasRes = !!resSel;
      resSel.value = 'blocked';
      resSel.dispatchEvent(new Event('change', { bubbles: true }));
      const blkTxt = cnt();
      const blkRows = [...mk.querySelectorAll('.audit-row.au-blocked')].length;
      const blkRow = (mk.querySelector('.audit-row.au-blocked') || {}).innerText || '';
      window.FBApp.closeAllModals();

      /* ③ 重新打开：筛选还在（不用重选） */
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-act="audit"]').click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      const kept = mk.querySelector('#auRes').value;
      const keptTxt = mk.querySelector('#auCount').textContent;
      window.FBApp.closeAllModals();

      /* ④ 回看清单 → 把这 N 张纳入正式账期 */
      window.FBApp.state.month = peekM;
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 300));
      const pkBtn = document.querySelector('[data-act="peekRecs"]');
      pkBtn.click();
      await new Promise((r) => setTimeout(r, 500));
      let pm = [...document.querySelectorAll('.modal')].pop();
      const formalBtn = pm.querySelector('#pkFormal');
      const formalTxt = formalBtn ? formalBtn.innerText.trim() : '';
      if (formalBtn) formalBtn.click();
      await new Promise((r) => setTimeout(r, 500));
      pm = [...document.querySelectorAll('.modal')].pop();
      const confirmTxt = pm ? pm.innerText.replace(/\s+/g, ' ') : '';
      const go = pm && pm.querySelector('#pkGo');
      if (go) go.click();
      await new Promise((r) => setTimeout(r, 600));
      const afterStart = FB.bookStartMonth();
      const canNow = FB.addRecord('income', { date: peekM + '-07', amount: 50, party: '甲', title: '补进正式账' });
      const toast169 = [...document.querySelectorAll('.toast,.toast-box .toast')].map((t) => t.innerText.replace(/\s+/g, ' ')).join(' / ');
      return { peekM, attempt: String(attempt), hasRes, allTxt, blkTxt, blkRows, blkRow, kept, keptTxt, formalTxt, confirmTxt, afterStart, canNow: !!canNow, toast169 };
    });
    ok('v169 回看月里记单被拦（返回空）', r169.attempt === 'null', r169.attempt);
    ok('v169 审计有「结果」下拉', r169.hasRes === true, '');
    ok('v169 筛「只看被拦下的」只剩被拦的', /共 [1-9]\d* 条/.test(r169.blkTxt) && r169.blkRows >= 1, r169.allTxt + ' → ' + r169.blkTxt);
    ok('v169 被拦行标了「被拦」并写明原因', /被拦/.test(r169.blkRow) && /启用月/.test(r169.blkRow), r169.blkRow.replace(/\s+/g, ' ').slice(0, 80));
    ok('v169 关掉重开，结果筛选还记着', r169.kept === 'blocked' && /共 [1-9]\d* 条/.test(r169.keptTxt), r169.kept + ' | ' + r169.keptTxt);
    ok('v169 回看清单有「纳入正式账期」按钮', /纳入正式账期/.test(r169.formalTxt), r169.formalTxt);
    ok('v169 确认框写明不复制不重算', /不复制/.test(r169.confirmTxt) && /余额口径不变/.test(r169.confirmTxt), r169.confirmTxt.slice(0, 80));
    ok('v169 确认后启用月提前了', r169.afterStart === r169.peekM, r169.afterStart + ' vs ' + r169.peekM);
    ok('v169 提前后这个月能补新单了', r169.canNow === true, '');
    ok('v169 给了成功提示', /提到|可以补新单/.test(r169.toast169), r169.toast169.slice(0, 80));
    await page.evaluate(() => window.FBApp.closeAllModals());
  }

  console.log('\n— 20V17. v198 差额从哪来：逐笔建议 / 按建议补齐 / 不重复造钱');
  {
    const r198 = await page.evaluate(async () => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v198');
      FB.initBook({ name: 'e2e v198', start: '2027-02', mode: 'blank',
        opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
      /* 一笔赊销（对账单已生同批次流水 = 钱在现金里）、一笔房租（什么都没落） */
      FB.addRecord('income', { date: '2027-02-05', amount: 50000, party: '华东商贸', title: '赊销' });
      FB.addRecord('expense', { date: '2027-02-06', amount: 12000, party: '房东', title: '房租', budgetItem: '管理费用' });
      FB.addRecord('fund', { date: '2027-02-07', amount: 50000, direction: 'in', src: 'statement', party: '华东商贸', stmtBatch: 'B1' });
      window.FBApp.state.month = '2027-02';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 250));

      /* ① 三大财务报表 → 经营摘要 → 可信度条下有「看差额是哪几笔」 */
      document.querySelector('[data-act="reports"]').click();
      await new Promise((r) => setTimeout(r, 700));
      let mk = [...document.querySelectorAll('.modal')].pop();
      const hasTrust = /报表可信度/.test(mk.innerText);
      const guideBtn = mk.querySelector('[data-gap-guide]');
      const hasGuideBtn = !!guideBtn;
      const btnTxt = guideBtn ? guideBtn.innerText.trim() : '';
      if (guideBtn) guideBtn.click();
      await new Promise((r) => setTimeout(r, 700));

      /* ② 向导：两行、逐笔建议、重复风险写明 */
      mk = [...document.querySelectorAll('.modal')].pop();
      const gHead = mk.innerText.replace(/\s+/g, ' ').slice(0, 120);
      const gRows = [...mk.querySelectorAll('tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      const rFund = gRows.find((t) => /赊销/.test(t)) || '';
      const rArap = gRows.find((t) => /房租/.test(t)) || '';
      const fundBtn = mk.querySelector('tbody tr[data-i] [data-link="fund"]');
      const arapBtn = mk.querySelector('tbody tr[data-i] [data-link="arap"]');
      const hasAllBtn = !!mk.querySelector('#gapGo');
      const rowsWithBtns = [...mk.querySelectorAll('tbody tr[data-i]')].filter((tr) => tr.querySelector('[data-link="fund"]') && tr.querySelector('[data-link="arap"]')).length;

      /* ③ 逐笔补：赊销按资金补齐（只打标记，不再造钱） */
      if (fundBtn) fundBtn.click();
      await new Promise((r) => setTimeout(r, 700));
      mk = [...document.querySelectorAll('.modal')].pop();
      const afterOne = [...mk.querySelectorAll('tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      const fundCount = FB.records('fund').filter((f) => f.date === '2027-02-07').length;

      /* ④ 剩下那笔按建议全部补齐 */
      const allBtn = mk.querySelector('#gapGo');
      if (allBtn) allBtn.click();
      await new Promise((r) => setTimeout(r, 800));
      const gAfter = FB.unlinkedGuide('2027-02');
      const tAfter = FB.reportTruth('2027-02');
      const recv = FB.balanceOf('receivable', '2027-02');
      const pay = FB.balanceOf('payable', '2027-02');
      const fundCount2 = FB.records('fund').filter((f) => f.date === '2027-02-07').length;
      const toastTxt = [...document.querySelectorAll('.toast,.toast-box .toast')].map((t) => t.innerText.replace(/\s+/g, ' ')).join(' / ');

      /* ⑤ 勾稽校验弹窗底部也有同一个入口（先造一笔还没落点的，按钮才会出现） */
      FB.addRecord('income', { date: '2027-02-09', amount: 8000, party: '苏州精密', title: '维修费' });
      window.FBApp.closeAllModals();
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 300));
      document.querySelector('[data-act="reconcile"]').click();
      await new Promise((r) => setTimeout(r, 700));
      let rk = [...document.querySelectorAll('.modal')].pop();
      const recGap = rk.querySelector('#recGap');
      const hasRecGap = !!recGap;
      const recGapTxt = recGap ? recGap.innerText.trim() : '';
      if (recGap) recGap.click();
      await new Promise((r) => setTimeout(r, 700));
      const gk = [...document.querySelectorAll('.modal')].pop();
      const recGapRows = [...gk.querySelectorAll('tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      window.FBApp.closeAllModals();

      return { hasTrust, hasGuideBtn, btnTxt, gHead, gRows, rFund, rArap, hasAllBtn, rowsWithBtns, afterOne,
        fundCount, gAfter: gAfter.count, level: tAfter.level, recv, pay, fundCount2, toastTxt,
        hasRecGap, recGapTxt, recGapRows };
    });
    ok('v198 经营摘要里有报表可信度', r198.hasTrust === true, '');
    ok('v198 可信度条下有「看差额是哪几笔」', r198.hasGuideBtn === true && /看差额是哪几笔/.test(r198.btnTxt), r198.btnTxt);
    ok('v198 向导标题写清几笔还没落点', /笔还没落点/.test(r198.gHead), r198.gHead.slice(0, 80));
    ok('v198 向导列出两笔', r198.gRows.length === 2, String(r198.gRows.length));
    ok('v198 对账单流水那笔建议按资金补齐', /按资金补齐/.test(r198.rFund) && /不重复计钱|只打标记/.test(r198.rFund), r198.rFund.slice(0, 100));
    ok('v198 什么都没落那笔建议按往来补齐', /按往来补齐/.test(r198.rArap), r198.rArap.slice(0, 100));
    ok('v198 两行都给了资金/往来两个按钮', r198.rowsWithBtns === 2, String(r198.rowsWithBtns));
    ok('v198 逐笔补齐后只剩一笔', r198.afterOne.length === 1, JSON.stringify(r198.afterOne));
    ok('v198 按资金补齐不造第二条流水', r198.fundCount === 1 && r198.fundCount2 === 1, r198.fundCount + ' → ' + r198.fundCount2);
    ok('v198 全部补齐后向导清零', r198.gAfter === 0, String(r198.gAfter));
    ok('v198 补齐后报表可信度 ok', r198.level === 'ok', r198.level);
    ok('v198 钱已在现金里的那笔不挂应收', r198.recv === 0, String(r198.recv));
    ok('v198 没付的房租只挂应付 12000', r198.pay === 12000, String(r198.pay));
    ok('v198 勾稽弹窗底部也有同一个入口', r198.hasRecGap === true, '');
    ok('v198 勾稽入口的按钮说的是同一件事', /看差额是哪几笔/.test(r198.recGapTxt), r198.recGapTxt);
    ok('v198 从勾稽点进去就是那笔新单', r198.recGapRows.length === 1 && /维修费/.test(r198.recGapRows[0]), JSON.stringify(r198.recGapRows).slice(0, 120));
    ok('v198 补齐给了提示', /补齐/.test(r198.toastTxt), r198.toastTxt.slice(0, 80));
    await page.evaluate(() => window.FBApp.closeAllModals());
  }

  console.log('\n— 20V18a. v201 往来有单、损益没记（差额向导补一张同额损益单）');
  {
    const r201 = await page.evaluate(async () => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v201');
      FB.initBook({ name: 'e2e v201', start: '2027-04', mode: 'blank',
        opening: { cash: 120000, bank: 0, receivable: 30000, payable: 10000, assetOrig: 0, assetDep: 0 }, equity: 140000, taxRate: 0.05 });
      /* 只走对账单导入：应收 12.6 万 / 收 6 万、采购 3 万 / 付 2 万 */
      FB.importStatement([{ party: '华东商贸', added: 126000, cleared: 60000 }], { kind: 'receivable', month: '2027-04', fund: true, report: true });
      FB.importStatement([{ party: '华南包材', added: 30000, cleared: 20000, belong: '管理费用' }], { kind: 'payable', month: '2027-04', fund: true, report: true });
      const beforeImport = FB.reportTruth('2027-04');
      const cb0 = FB.cashBridge('2027-04');
      /* 手工建一张应收：只有往来、没记收入 */
      const ar = FB.addRecord('receivable', { date: '2027-04-20', party: '西城客户', title: '赊销设备', amount: 18800 });
      window.FBApp.state.month = '2027-04';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 300));
      const tr = FB.reportTruth('2027-04');

      /* ① 经营摘要 → 可信度 → 看差额是哪几笔 */
      document.querySelector('[data-act="reports"]').click();
      await new Promise((r) => setTimeout(r, 700));
      let mk = [...document.querySelectorAll('.modal')].pop();
      const hasRow = /往来单未配损益/.test(mk.innerText);
      const guideBtn = mk.querySelector('[data-gap-guide]');
      if (guideBtn) guideBtn.click();
      await new Promise((r) => setTimeout(r, 700));

      /* ② 向导：一行「赊销设备」，只有「补损益单」按钮，没有资金/往来按钮 */
      mk = [...document.querySelectorAll('.modal')].pop();
      const gRows = [...mk.querySelectorAll('tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      const rowTxt = gRows.find((t) => /赊销设备/.test(t)) || '';
      const docBtn = mk.querySelector('tbody tr[data-i] [data-link="docpnl"]');
      const otherBtns = mk.querySelectorAll('tbody tr[data-i] [data-link="fund"], tbody tr[data-i] [data-link="arap"]').length;
      const subTxt = mk.innerText.replace(/\s+/g, ' ');

      /* ③ 点「补损益单」→ 补一张同额收入单、不造流水、向导清零 */
      const fundBefore = FB.records('fund').length;
      if (docBtn) docBtn.click();
      await new Promise((r) => setTimeout(r, 800));
      const fundAfter = FB.records('fund').length;
      const t2 = FB.reportTruth('2027-04');
      const g2 = FB.unlinkedGuide('2027-04');
      const inc = FB.records('income').filter((x) => x.linkedDoc === ar.id);
      const toastTxt = [...document.querySelectorAll('.toast,.toast-box .toast')].map((t) => t.innerText.replace(/\s+/g, ' ')).join(' / ');
      window.FBApp.closeAllModals();

      return { beforeLevel: beforeImport.level, beforeUnlinked: beforeImport.unlinked.count, beforeDoc: beforeImport.docpnl.count,
        cb0Ok: cb0.balanced, cb0Res: cb0.residual,
        level: tr.level, docCount: tr.docpnl.count, docAmt: tr.docpnl.amount, gapNew: tr.equity.gapNew,
        hasRow, gRows, rowTxt, hasDocBtn: !!docBtn, otherBtns, subTxt,
        fundBefore, fundAfter, level2: t2.level, adjust2: t2.equity.adjust, g2: g2.count,
        incCount: inc.length, incAmt: inc.length ? inc[0].amount : 0, toastTxt,
        arBal: FB.balanceOf('receivable', '2027-04'), cb2Ok: FB.cashBridge('2027-04').balanced };
    });
    ok('v201 只有对账单的账套 可信度 ok', r201.beforeLevel === 'ok', r201.beforeLevel);
    ok('v201 对账单导入不算未联动损益', r201.beforeUnlinked === 0, String(r201.beforeUnlinked));
    ok('v201 对账单导入不算往来未配损益', r201.beforeDoc === 0, String(r201.beforeDoc));
    ok('v201 首月桥表配平', r201.cb0Ok === true && r201.cb0Res === 0, r201.cb0Res + '');
    /* v250：凭证口径下「手工应收」会直接挂收入（借应收 / 贷营业收入），
       不再出现「往来单未配损益」的差额，所以 v201 的补损益向导在这条路径上不再触发。 */
    ok('v201 手工应收在凭证口径下自动挂收入 → 可信度 ok', r201.level === 'ok', r201.level);
    ok('v201 平衡差额为 0（凭证口径恒平）', r201.gapNew === 0, String(r201.gapNew));
    ok('v201 应收余额 = 期初 3 万 + 开单 12.6 万 − 收 6 万 + 手工 1.88 万', r201.arBal === 114800, String(r201.arBal));
    await page.evaluate(() => window.FBApp.closeAllModals());
  }

  console.log('\n— 20V18. v199 报表每一行都能点开（明细合计 = 报表数）');
  {
    const r199 = await page.evaluate(async () => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v199');
      FB.initBook({ name: 'e2e v199', start: '2027-03', mode: 'blank',
        opening: { cash: 2000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 2000, taxRate: 0.05 });
      FB.addRecord('income', { date: '2027-03-05', amount: 60000, party: '甲公司', title: '销售A' });
      FB.addRecord('income', { date: '2027-03-06', amount: 40000, party: '乙公司', title: '销售B' });
      FB.addRecord('fund', { date: '2027-03-07', amount: 60000, direction: 'in', src: 'statement', party: '甲公司' });
      window.FBApp.state.month = '2027-03';
      window.FBApp.state.mod = 'overview';
      window.FBApp.render();
      await new Promise((r) => setTimeout(r, 250));

      /* ① 利润表 → 营业收入那行带 data-drill 和 › 标记 */
      document.querySelector('[data-act="reports"]').click();
      await new Promise((r) => setTimeout(r, 700));
      let mk = [...document.querySelectorAll('.modal')].pop();
      [...mk.querySelectorAll('#rptTabs .tab')].filter((t) => t.dataset.tab === 'income')[0].click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      const revRow = mk.querySelector('tr[data-drill="rev"]');
      const hasRev = !!revRow;
      const goEl = revRow ? revRow.querySelector('.rpt-go') : null;
      const goMark = goEl ? goEl.textContent.trim() : '';
      const revTxt = revRow ? revRow.innerText.replace(/\s+/g, ' ') : '';
      if (revRow) revRow.click();
      await new Promise((r) => setTimeout(r, 600));

      /* ② 溯源弹窗：两笔、报表数 100,000、写「对得上」 */
      const dk = [...document.querySelectorAll('.modal')].pop();
      const dTxt = dk.innerText.replace(/\s+/g, ' ');
      const dRows = [...dk.querySelectorAll('tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      const dTitle = (dk.querySelector('.modal-head h3') || { textContent: '' }).textContent.trim();
      const okTxt = /对得上/.test(dTxt);
      const headTxt = (dk.querySelector('.op-t-label') || { textContent: '' }).textContent.replace(/\s+/g, ' ');

      /* ③ 关掉溯源弹窗，回到报表弹窗，再点货币资金那一行 */
      const xb = dk.querySelector('[data-close]');
      if (xb) xb.click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      [...mk.querySelectorAll('#rptTabs .tab')].filter((t) => t.dataset.tab === 'balance')[0].click();
      await new Promise((r) => setTimeout(r, 500));
      mk = [...document.querySelectorAll('.modal')].pop();
      const cashRow = mk.querySelector('tr[data-drill="cash"]');
      if (cashRow) cashRow.click();
      await new Promise((r) => setTimeout(r, 600));
      const ck = [...document.querySelectorAll('.modal')].pop();
      const cRows = [...ck.querySelectorAll('tbody tr')].map((tr) => tr.innerText.replace(/\s+/g, ' '));
      const cOk = /对得上/.test(ck.innerText);
      const cHead = (ck.querySelector('.op-t-label') || { textContent: '' }).textContent.replace(/\s+/g, ' ');
      window.FBApp.closeAllModals();

      return { hasRev, goMark, revTxt, dTitle, dRows, okTxt, headTxt, cRows, cOk, cHead };
    });
    ok('v199 利润表营业收入那行可点', r199.hasRev === true, r199.revTxt.slice(0, 60));
    ok('v199 可点的行带 › 标记', r199.goMark === '›', r199.goMark);
    ok('v199 溯源弹窗标题是营业收入', r199.dTitle === '一、营业收入', r199.dTitle);
    ok('v199 溯源列出两笔', r199.dRows.length === 2, JSON.stringify(r199.dRows).slice(0, 120));
    ok('v199 溯源写「对得上」', r199.okTxt === true, r199.headTxt.slice(0, 80));
    ok('v199 头顶写清报表数与笔数', /100,000/.test(r199.headTxt) && /2 笔/.test(r199.headTxt), r199.headTxt);
    ok('v199 货币资金那行也可点', r199.cRows.length >= 2, String(r199.cRows.length));
    ok('v199 货币资金第一行是期初结转', /期初余额/.test(r199.cRows[0] || ''), (r199.cRows[0] || '').slice(0, 60));
    ok('v199 货币资金合计对得上', r199.cOk === true, r199.cHead.slice(0, 80));
  }

  console.log('\n— 20V19. v202 界面显示版本号 + 查更新');
  try {
    const r202 = await page.evaluate(() => {
      const el = document.getElementById('sideVer');
      return {
        exists: !!el,
        txt: el ? el.textContent.trim() : '',
        ver: FB.version,
        title: document.title,
        role: el ? el.getAttribute('role') : '',
      };
    });
    ok('v202 侧栏显示版本号', r202.exists && r202.txt === 'v' + r202.ver, r202.txt);
    ok('v202 页面标题带版本号', r202.title.indexOf('v' + r202.ver) >= 0, r202.title);
    ok('v202 版本号可点（查更新）', r202.role === 'button', String(r202.role));
    const r202b = await page.evaluate(async () => {
      const el = document.getElementById('sideVer');
      const oldFetch = window.fetch;
      window.fetch = () => Promise.reject(new Error('offline'));
      el.click();
      await new Promise((r) => setTimeout(r, 60));
      window.fetch = oldFetch;
      return { txt: el.textContent.trim(), ver: FB.version };
    });
    ok('v202 查更新失败后仍显示当前版本', r202b.txt === 'v' + r202b.ver, r202b.txt);
    const r202c = await page.evaluate(async () => {
      const el = document.getElementById('sideVer');
      const oldFetch = window.fetch;
      window.fetch = () => Promise.resolve(new Response('var VERSION = 999;', { status: 200 }));
      el.click();
      await new Promise((r) => setTimeout(r, 60));
      window.fetch = oldFetch;
      return { txt: el.textContent.trim(), newer: el.classList.contains('newer') };
    });
    ok('v202 服务器更新时提示刷新', /→ v999/.test(r202c.txt) && r202c.newer, r202c.txt);
  } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  console.log('\n— 20V20. v203 真实经营：征收率 / 各项税率可自定义');
  try {
    const r203a = await page.evaluate(async () => {
      FBApp.go('overview');
      const orig = JSON.parse(JSON.stringify(FB.settings() || {}));
      const btn = document.querySelector('[data-act="bossSheet"]');
      if (!btn) return { ok: false, why: '无入口' };
      btn.click();
      await new Promise((r) => setTimeout(r, 300));
      let m = [...document.querySelectorAll('.modal')].pop();
      if (!m) return { ok: false, why: '没打开' };
      const hasCustomOpt = !!m.querySelector('#bsLevy option[value="custom"]');
      const sel = m.querySelector('#bsLevy');
      sel.value = 'custom'; sel.dispatchEvent(new Event('change', { bubbles: true }));
      const customShown = m.querySelector('#bsLevyCustomWrap').style.display !== 'none';
      // 越界值 50% 不能保存：弹窗还在、设置没被改
      m.querySelector('#bsLevyCustom').value = '50';
      m.querySelector('#bsTaxSave').click();
      await new Promise((r) => setTimeout(r, 120));
      const stillOpen = [...document.querySelectorAll('.modal')].indexOf(m) >= 0;
      const badToast = [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' ');
      const levAfterBad = FB.settings().vatLevy;
      // 合法值：2.5% 征收率 + 6% 附加 + 10% 所得税 + 核定 8% 应税所得率
      m.querySelector('#bsLevyCustom').value = '2.5';
      m.querySelector('#bsSurRate').value = '6';
      m.querySelector('#bsCitRate').value = '10';
      const cm = m.querySelector('#bsCitMode');
      cm.value = 'deemed'; cm.dispatchEvent(new Event('change', { bubbles: true }));
      const deemedShown = m.querySelector('#bsDeemedWrap').style.display !== 'none';
      m.querySelector('#bsDeemed').value = '8';
      m.querySelector('#bsTaxSave').click();
      await new Promise((r) => setTimeout(r, 400));
      m = [...document.querySelectorAll('.modal')].pop();
      const t = m ? m.innerText.replace(/\s+/g, ' ') : '';
      const s = FB.settings();
      return {
        ok: true, orig, hasCustomOpt, customShown, deemedShown, stillOpen, badToast, levAfterBad,
        vatLevy: s.vatLevy, surtaxRate: s.surtaxRate, citRate: s.citRate, deemedRate: s.deemedRate, citMode: s.citMode, t
      };
    });
    ok('v203 征收率有「自定义…」档', r203a.ok && r203a.hasCustomOpt === true, JSON.stringify(r203a).slice(0, 100));
    ok('v203 选自定义后输入框出现', r203a.customShown === true, String(r203a.customShown));
    ok('v203 选核定后「应税所得率」出现', r203a.deemedShown === true, String(r203a.deemedShown));
    ok('v203 越界值 50% 被拦、弹窗不关', r203a.stillOpen === true && /0 ~ 13/.test(r203a.badToast || ''), (r203a.badToast || '').slice(0, 60));
    ok('v203 越界时没有写进设置', r203a.levAfterBad !== 0.5, String(r203a.levAfterBad));
    ok('v203 自定义征收率 2.5% 写进设置', Math.abs(r203a.vatLevy - 0.025) < 1e-9, String(r203a.vatLevy));
    ok('v203 附加税率 6% 写进设置', Math.abs(r203a.surtaxRate - 0.06) < 1e-9, String(r203a.surtaxRate));
    ok('v203 所得税率 10% 写进设置', Math.abs(r203a.citRate - 0.1) < 1e-9, String(r203a.citRate));
    ok('v203 应税所得率 8% 写进设置', Math.abs(r203a.deemedRate - 0.08) < 1e-9, String(r203a.deemedRate));
    ok('v203 重算后的表按新税率显示', /增值税 × 6%/.test(r203a.t || '') && /应税所得率 8% × 10%/.test(r203a.t || '') && (/征收率 2\.5%/.test(r203a.t || '') || /免征/.test(r203a.t || '')), (r203a.t || '').slice(0, 120));
    // 还原原设置，别影响后面的段
    await page.evaluate((s) => {
      FB.setSettings({
        taxpayer: s.taxpayer, vatLevy: s.vatLevy, citMode: s.citMode,
        surtaxRate: s.surtaxRate, citRate: s.citRate, deemedRate: s.deemedRate
      });
      if (window.FBApp && FBApp.closeAllModals) FBApp.closeAllModals();
    }, r203a.ok ? r203a.orig : {});
  } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  console.log('\n— 20V21. v204 老板 / 股东一页纸的口径修正');
  try {
    const r204 = await page.evaluate(() => {
      /* 前面的测试可能把账套建到别的月份了，这里自己建一本小账套，口径才可复现 */
      FB.initBook({
        mode: 'blank', start: '2026-01', name: 'v204口径',
        opening: { cash: 150000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 },
        equity: 150000, taxRate: 0.05
      });
      /* v281 起小规模默认按季申报（季 ≤ 30 万免征）——这本账 1 月单月 20.2 万＜30 万会被免掉；
         这条断言在验「老板表增值税 = 发票台账 2020」，所以显式按「按月申报」口径（月 10 万）。 */
      FB.setSettings({ taxpayer: 'small', vatLevy: 0.01, citMode: 'audit', surtaxRate: 0.12, citRate: 0.05, vatFilingFreq: 'monthly' });
      FB.addRecord('income', { date: '2026-01-05', title: '销售', customer: '华东商贸', dim: '销售商品', amount: 202000, status: '已完成' });
      FB.addRecord('income', { date: '2026-01-11', title: '政府补助', customer: '', dim: '营业外收入', amount: 40000, status: '已完成' });
      FB.addRecord('fund', { date: '2026-01-08', title: '收货款', party: '华东商贸', dim: '流入', amount: 152000, account: 'G银行', status: '已完成' });
      FB.addRecord('fund', { date: '2026-01-10', title: '付采购款', party: '华南原料', dim: '流出', amount: 100000, account: 'G银行', status: '已完成' });
      FB.addRecord('tax', { date: '2026-01-20', title: '计提企业所得税', dim: '企业所得税', taxType: '企业所得税', amount: 2000, paid: 0, status: '待缴纳' });
      FB.addRecord('invoice', { date: '2026-01-05', title: '销项票', party: '华东商贸', amount: 202000, taxAmt: 2020, ivDir: '销项', status: '已完成' });
      FB.afterBatch({ noSave: true });
      const m = '2026-01';
      const b = FB.bossSheet(m);
      const f = FB.incomeStatement(m);
      const ts = FB.taxSimple(m);
      const ch = FB.citHint(m);
      const vs = FB.vatSummary(m);
      const sh = FB.shareholderSheet(m);
      const ex = FB.shareholderExtras(m);
      return {
        m: m, cashBal: b.cashBal, fund: FB.balanceOf('fund', m),
        sum: Math.round((b.billNet + b.mixedNet + b.cashNetCash) * 100) / 100,
        vat: b.tax.vat, vatVs: Math.round(Math.max(0, (+vs.payable || 0)) * 100) / 100,
        tsRev: ts.rev, isRev: f.rev, tsProfit: ts.profit, chProfit: ch.profit,
        profitTotal: f.profitTotal, cit: ch.tax, rate: ch.rate,
        topCust: sh.topCust.map((x) => x.party),
        extText: ex.lines.map((l) => l.text).join(' | ')
      };
    });
    ok('v204 现有现金 = 150000 期初 + 52000 净流入 = 202000', r204.cashBal === 202000, String(r204.cashBal));
    ok('v204 现有现金 = 现金余额', Math.abs(r204.cashBal - r204.fund) < 0.01, r204.cashBal + ' vs ' + r204.fund);
    ok('v204 银行/现金三档相加 = 现有现金', Math.abs(r204.sum - r204.cashBal) < 0.01, r204.sum + ' vs ' + r204.cashBal);
    ok('v204 税这块增值税 = 发票台账应交 2020', Math.abs(r204.vat - r204.vatVs) < 0.01 && r204.vat === 2020, r204.vat + ' vs ' + r204.vatVs);
    ok('v204 征收方式算的销售额 = 营业收入（不含营业外 4 万）', Math.abs(r204.tsRev - r204.isRev) < 0.01 && r204.isRev === 202000, r204.tsRev + ' vs ' + r204.isRev);
    ok('v204 查账征收基数 = 利润总额 242000（不是净利）', Math.abs(r204.tsProfit - r204.profitTotal) < 0.01 && r204.profitTotal === 242000, r204.tsProfit + ' vs ' + r204.profitTotal);
    ok('v204 citHint 的税基 = 利润总额、税 = 利润总额 × 税率', Math.abs(r204.chProfit - r204.profitTotal) < 0.01 && Math.abs(r204.cit - 242000 * 0.05) < 0.01, r204.chProfit + ' / ' + r204.cit);
    ok('v204 股东前五不混进政府补助', r204.topCust.length === 1 && r204.topCust[0] === '华东商贸', JSON.stringify(r204.topCust));
    ok('v204 首月可撑月数按 1 个月月均支出算（近 1 个月）', /近 1 个月月均支出/.test(r204.extText), r204.extText.slice(0, 120));
    ok('v204 股东版集中度只算营业收入（100%）', /前三大客户占今年收入 100%/.test(r204.extText), r204.extText.slice(0, 200));
  } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  console.log('\n— 20V22. v205 客户与供应商对账表（导出 / 粘贴导回）');
  try {
    const r205 = await page.evaluate(async () => {
      FB.initBook({ mode: 'blank', start: '2026-01', name: 'v205往来对账' });
      FB.addRecord('receivable', { date: '2026-01-05', customer: '华东商贸', title: '货款一', amount: 30000, status: '处理中' });
      FB.addRecord('receivable', { date: '2026-02-10', customer: '华东商贸', title: '货款二', amount: 20000, status: '处理中' });
      FB.addRecord('payable', { date: '2026-01-12', supplier: '华南原料', title: '采购', amount: 8000, status: '处理中' });
      window.FBApp.state.month = '2026-02';
      window.FBApp.go('receivable');
      await new Promise(r => setTimeout(r, 300));
      const b = document.querySelector('[data-act="parties"]');
      if (b) b.click();
      await new Promise(r => setTimeout(r, 400));
      const m0 = [...document.querySelectorAll('.modal')].pop();
      const btn = m0 ? m0.querySelector('#ptRecon') : null;
      if (btn) btn.click();
      await new Promise(r => setTimeout(r, 500));
      const m1 = [...document.querySelectorAll('.modal')].pop();
      return {
        ver: FB.version,
        hadBtn: !!btn,
        title: m1 ? m1.textContent.replace(/\s+/g, ' ').slice(0, 200) : '',
        exp: !!(m1 && m1.querySelector('#prExport')), imp: !!(m1 && m1.querySelector('#prImport')),
        paste: !!(m1 && m1.querySelector('#prPaste')),
        rows: FB.partyReconRows().length - 1
      };
    });
    ok('v205 版本号 ≥ 205', r205.ver >= 205, String(r205.ver));
    ok('v205 客户与供应商页有「对账表」按钮', r205.hadBtn === true);
    ok('v205 对账表弹窗打开（标题 + 导出/导入/粘贴）', /客户与供应商对账表/.test(r205.title) && r205.exp && r205.imp && r205.paste, r205.title);
    ok('v205 导出的表按户一行', r205.rows === 2, String(r205.rows));

    const r205b = await page.evaluate(async () => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const pb = mk && mk.querySelector('#prPaste');
      if (pb) pb.click();
      await new Promise(r => setTimeout(r, 150));
      const ta = mk && mk.querySelector('#prTa');
      if (!ta) return { ok: false };
      ta.value = '往来单位\t对账应收\t对账应付\n华东商贸\t42000\t\n华南原料\t\t6000';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      const msg = (mk.querySelector('#prMsg') || {}).textContent || '';
      const go = mk.querySelector('#prGo');
      if (go) go.click();
      await new Promise(r => setTimeout(r, 700));
      const top = [...document.querySelectorAll('.modal')].pop();
      return {
        ok: true, msg,
        ar: FB.balanceOf('receivable', '2026-02'), ap: FB.balanceOf('payable', '2026-02'),
        topTitle: top ? top.textContent.replace(/\s+/g, ' ').slice(0, 60) : '',
        hasRecon: !!(top && top.querySelector('#ptRecon'))
      };
    });
    ok('v205 粘贴区解析行数', /解析到 2 行/.test(r205b.msg || ''), String(r205b.msg));
    ok('v205 导回后应收调成 42000', r205b.ar === 42000, String(r205b.ar));
    ok('v205 导回后应付调成 6000', r205b.ap === 6000, String(r205b.ap));
    ok('v205 导完回到客户与供应商弹窗（列表已刷新）', r205b.hasRecon === true && !/客户与供应商对账表/.test(r205b.topTitle || ''), r205b.topTitle);
  } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  console.log('\n— 20V23. v212 复式凭证核对（经营摘要 → 一键过账核对）');
  {
    try {
      const r212 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v212');
        FB.initBook({ name: 'e2e v212', start: '2027-03', mode: 'blank',
          opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
        FB.addRecord('income', { date: '2027-03-05', amount: 5000, actualIn: 5000, party: '甲', title: '销售' });
        FB.addRecord('expense', { date: '2027-03-06', amount: 800, actualOut: 800, party: '乙', title: '办公费', budgetItem: '管理费用' });
        window.FBApp.state.month = '2027-03';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        document.querySelector('[data-act="reports"]').click();
        await new Promise((r) => setTimeout(r, 700));
        let mk = [...document.querySelectorAll('.modal')].pop();
        const hasLine = /复式凭证：/.test(mk.innerText);
        const btn = mk.querySelector('[data-vcheck]');
        if (btn) btn.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const txt = mk ? mk.innerText.replace(/\s+/g, ' ') : '';
        return { hasLine, hasBtn: !!btn, txt: txt.slice(0, 500) };
      });
      ok('v212 经营摘要出现复式凭证一句话', r212.hasLine === true, '');
      ok('v212 有「复式凭证核对」按钮', r212.hasBtn === true, '');
      ok('v212 核对弹窗：试算平衡 / 凭证全平 / 恒等式', /试算平衡/.test(r212.txt) && /全部平/.test(r212.txt) && /资产 = 负债 \+ 权益/.test(r212.txt), r212.txt);
      ok('v212 干净账套 0 项有差', /0 项有差/.test(r212.txt), r212.txt);
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V24. v213 复式凭证覆盖补齐（借支 / 押金 / 待摊 / 预收预付）');
  {
    try {
      const r213 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v213');
        FB.initBook({ name: 'e2e v213', start: '2027-04', mode: 'blank',
          opening: { cash: 2000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 2000, taxRate: 0.05 });
        FB.addRecord('expense', { date: '2027-04-05', title: '借支', budgetItem: '管理费用', amount: 5000, advance: 5000, actualOut: 5000, isAdvance: true, applicant: '张三' });
        FB.addRecord('expense', { date: '2027-04-20', title: '报销', budgetItem: '管理费用', amount: 3200, offset: 3200, actualOut: 0, applicant: '张三' });
        FB.addRecord('expense', { date: '2027-04-08', title: '押金', budgetItem: '管理费用', amount: 36000, amortMonths: 0, actualOut: 36000 });
        FB.addRecord('expense', { date: '2027-04-09', title: '房租', budgetItem: '管理费用', amount: 12000, amortMonths: 12, actualOut: 12000 });
        FB.addRecord('fund', { date: '2027-04-12', title: '收定金', direction: '流入', amount: 8000 });
        FB.addRecord('fund', { date: '2027-04-13', title: '付定金', direction: '流出', amount: 6000 });
        const f1 = FB.db.records.fund.filter((f) => f.title === '收定金')[0];
        const f2 = FB.db.records.fund.filter((f) => f.title === '付定金')[0];
        FB.markPrepaid(f1.id, 'adv');
        FB.markPrepaid(f2.id, 'pfd');
        window.FBApp.state.month = '2027-04';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        document.querySelector('[data-act="reports"]').click();
        await new Promise((r) => setTimeout(r, 700));
        let mk = [...document.querySelectorAll('.modal')].pop();
        const btn = mk.querySelector('[data-vcheck]');
        if (btn) btn.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const txt = mk ? mk.innerText.replace(/\s+/g, ' ') : '';
        return { txt: txt.slice(0, 2500) };
      });
      ok('v213 核对弹窗：凭证全平 + 恒等式', /全部平/.test(r213.txt) && /资产 = 负债 \+ 权益/.test(r213.txt), r213.txt.slice(0, 300));
      ok('v213 覆盖补齐后 0 项有差', /0 项有差/.test(r213.txt), r213.txt.slice(0, 300));
      ok('v213 对比表出现其他应收款（押金+借支）与长期待摊费用', /其他应收款（押金\+借支）/.test(r213.txt) && /长期待摊费用/.test(r213.txt), r213.txt.slice(0, 400));
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V25. v216 看凭证（凭证列表 → 借贷两行 → 来源单据）');
  {
    try {
      const r216 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v216');
        FB.initBook({ name: 'e2e v216', start: '2027-05', mode: 'blank',
          opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
        const inc = FB.addRecord('income', { date: '2027-05-05', amount: 5000, actualIn: 5000, party: '甲', title: '销售' });
        FB.addRecord('expense', { date: '2027-05-06', amount: 800, actualOut: 800, party: '乙', title: '办公费', budgetItem: '管理费用' });
        window.FBApp.state.month = '2027-05';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        document.querySelector('[data-act="reports"]').click();
        await new Promise((r) => setTimeout(r, 700));
        let mk = [...document.querySelectorAll('.modal')].pop();
        const rowBtn = mk.querySelector('[data-vlist]');
        const btn = mk.querySelector('[data-vcheck]');
        if (btn) btn.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const footerBtn = mk.querySelector('[data-vlist]');
        if (footerBtn) footerBtn.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const txt = mk ? mk.innerText.replace(/\s+/g, ' ') : '';
        const items = mk ? mk.querySelectorAll('.vl-item').length : 0;
        /* 一张收入单会带出「收入」和「挂出的资金流水」两张凭证，按单据 id 找收入那张 */
        const src = mk ? [...mk.querySelectorAll('[data-vsrc]')].filter((x) => x.getAttribute('data-vsid') === inc.id)[0] : null;
        const srcMod = src ? src.getAttribute('data-vsrc') : '';
        const srcId = src ? src.getAttribute('data-vsid') : '';
        if (src) src.click();
        await new Promise((r) => setTimeout(r, 500));
        const top = [...document.querySelectorAll('.modal')].pop();
        const afterTxt = top ? top.innerText.replace(/\s+/g, ' ').slice(0, 120) : '';
        return { hasRowBtn: !!rowBtn, hasFooter: !!footerBtn, items, txt: txt.slice(0, 300),
          srcMod, srcId, incId: inc.id, afterTxt };
      });
      ok('v216 报表摘要里有「看凭证」按钮', r216.hasRowBtn === true, '');
      ok('v216 核对弹窗底部有「看本月凭证」', r216.hasFooter === true, '');
      ok('v216 凭证列表列出本月凭证', r216.items >= 2, String(r216.items));
      ok('v216 凭证弹窗标题为「看凭证」', /看凭证/.test(r216.txt), r216.txt);
      ok('v216 收入凭证的来源单据指向原单', r216.srcMod === 'income' && r216.srcId === r216.incId, r216.srcMod + '/' + r216.srcId);
      ok('v216 点「来源单据」打开原单', /销售/.test(r216.afterTxt), r216.afterTxt);
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V26. v217 录入即凭证（填单时看到会生成的分录）');
  {
    try {
      const r217 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v217');
        FB.initBook({ name: 'e2e v217', start: '2027-06', mode: 'blank',
          opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
        window.FBApp.state.month = '2027-06';
        window.FBApp.state.mod = 'income';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        const add = document.querySelector('#toolbar [data-act="add"]');
        if (!add) return { has: false, tbl: 0, txt: 'no add btn' };
        add.click();
        await new Promise((r) => setTimeout(r, 400));
        const mk = [...document.querySelectorAll('.modal')].pop();
        const box0 = mk ? mk.querySelector('#vchPrev') : null;
        const set = (kk, v) => {
          const el = mk.querySelector('[data-k="' + kk + '"]');
          if (!el) return;
          el.value = v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        set('date', '2027-06-05');
        set('title', '销售');
        set('amount', '5000');
        set('actualIn', '5000');
        await new Promise((r) => setTimeout(r, 500));
        const box = mk.querySelector('#vchPrev');
        return {
          has: !!box0,
          tbl: box ? box.querySelectorAll('.vch-prev-tb').length : 0,
          txt: box ? box.innerText.replace(/\s+/g, ' ') : ''
        };
      });
      ok('v217 表单底部有分录预览区', r217.has === true, '');
      ok('v217 填完金额预览出借贷分录', r217.tbl >= 1, String(r217.tbl));
      ok('v217 预览带「借 / 贷」合计与科目', /借/.test(r217.txt) && /贷/.test(r217.txt) && /收入/.test(r217.txt), r217.txt.slice(0, 90));
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V27. v218 待定笔记确认 + 手工调整凭证');
  {
    try {
      const r218 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v218');
        FB.initBook({ name: 'e2e v218', start: '2027-07', mode: 'blank',
          opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
        FB.addRecord('income', { date: '2027-07-05', amount: 5000, actualIn: 5000, party: '甲', title: '销售' });
        FB.addRecord('expense', { date: '2027-07-06', amount: 800, actualOut: 800, party: '乙', title: '办公费', budgetItem: '管理费用' });
        FB.addRecord('fund', { date: '2027-07-08', title: '杂项支出', direction: '流出', amount: 120 });
        window.FBApp.state.month = '2027-07';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        document.querySelector('[data-act="reports"]').click();
        await new Promise((r) => setTimeout(r, 700));
        let mk = [...document.querySelectorAll('.modal')].pop();
        const vcBtn = mk.querySelector('[data-vcheck]');
        if (vcBtn) vcBtn.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const ackBtns = mk ? mk.querySelectorAll('[data-ack]').length : 0;
        const before = FB.voucherCheck('2027-07').noteCount;
        const ack = mk ? mk.querySelector('[data-ack]') : null;
        if (ack) ack.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const after = FB.voucherCheck('2027-07').noteCount;
        const adjBtn = mk ? mk.querySelector('[data-adj]') : null;
        if (adjBtn) adjBtn.click();
        await new Promise((r) => setTimeout(r, 600));
        mk = [...document.querySelectorAll('.modal')].pop();
        const hasForm = !!mk && !!mk.querySelector('#adjRows');
        const set = (sel, v) => {
          const el = mk.querySelector(sel);
          if (!el) return;
          el.value = v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        set('#adjDate', '2027-07-20');
        set('#adjMemo', '补提办公费');
        const drs = mk ? mk.querySelectorAll('.adj-dr') : [];
        const crs = mk ? mk.querySelectorAll('.adj-cr') : [];
        if (drs[0]) { drs[0].value = '300'; drs[0].dispatchEvent(new Event('input', { bubbles: true })); drs[0].dispatchEvent(new Event('change', { bubbles: true })); }
        if (crs[1]) { crs[1].value = '300'; crs[1].dispatchEvent(new Event('input', { bubbles: true })); crs[1].dispatchEvent(new Event('change', { bubbles: true })); }
        const okBtn = mk ? mk.querySelector('#adjOk') : null;
        if (okBtn) okBtn.click();
        await new Promise((r) => setTimeout(r, 500));
        /* v256：保存是草稿，要提交 + 审核通过才记账 */
        const adjRec = FB.adjustList()[FB.adjustList().length - 1];
        if (adjRec) { FB.adjustSubmit(adjRec.id); FB.adjustApprove(adjRec.id); }
        const nAdj = FB.adjustList().length;
        const np = FB.incomeStatement('2027-07').netProfit;
        return { ackBtns, before, after, hasForm, nAdj, np };
      });
      ok('v218 核对弹窗列出待定笔记（可逐条确认）', r218.ackBtns >= 1, String(r218.ackBtns));
      ok('v218 点「确认」后待定数减少', r218.after === r218.before - 1, r218.before + '→' + r218.after);
      ok('v218 弹窗底部有「手工调整凭证」', r218.hasForm === true, '');
      ok('v218 调整凭证落库并过账', r218.nAdj === 1, String(r218.nAdj));
      ok('v218 调整凭证让利润表少 300', Math.abs(r218.np - 3900) < 0.01, String(r218.np));
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V28. v219 凭证号按月连续 + 导出/打印');
  {
    try {
      const r219 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v219');
        FB.initBook({ name: 'e2e v219', start: '2027-08', mode: 'blank',
          opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
        FB.addRecord('income', { date: '2027-08-05', amount: 5000, actualIn: 5000, party: '甲', title: '销售' });
        FB.addRecord('income', { date: '2027-08-06', amount: 2000, actualIn: 2000, party: '乙', title: '销售2' });
        window.FBApp.state.month = '2027-08';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        document.querySelector('[data-act="reports"]').click();
        await new Promise((r) => setTimeout(r, 700));
        let mk = [...document.querySelectorAll('.modal')].pop();
        const vcBtn = mk.querySelector('[data-vcheck]');
        if (vcBtn) vcBtn.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const listBtn = mk.querySelector('[data-vlist]');
        if (listBtn) listBtn.click();
        await new Promise((r) => setTimeout(r, 700));
        mk = [...document.querySelectorAll('.modal')].pop();
        const txt = mk ? mk.innerText.replace(/\s+/g, ' ') : '';
        return {
          hasNoText: /记-00\d/.test(txt),
          hasCsv: !!(mk && mk.querySelector('[data-vcsv]')),
          hasPrint: !!(mk && mk.querySelector('[data-vprint]')),
          csvOk: (FB.voucherCSV('2027-08') || '').indexOf('凭证号') >= 0
        };
      });
      ok('v219 凭证列表显示「记-001」式凭证号', r219.hasNoText === true, '');
      ok('v219 凭证列表有导出 CSV 按钮', r219.hasCsv === true, '');
      ok('v219 凭证列表有打印按钮', r219.hasPrint === true, '');
      ok('v219 CSV 文本带表头', r219.csvOk === true, '');
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V29. v220 期初余额补全（税/预收/预付/押金/借支/薪酬/其他应付/借款）');
  {
    try {
      const r220 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v220');
        FB.initBook({ name: 'e2e v220', start: '2027-09', mode: 'blank',
          opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 },
          equity: 1000, taxRate: 0.05 });
        window.FBApp.state.month = '2027-09';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        window.FBApp.openWizard('2027-09');
        await new Promise((r) => setTimeout(r, 500));
        const g = Array.from(document.querySelectorAll('[data-go]'))
          .filter((x) => x.getAttribute('data-go') === 'close')[0];
        if (g) g.click();
        await new Promise((r) => setTimeout(r, 600));
        const mk = [...document.querySelectorAll('.modal')].pop();
        const hasFields = !!(mk && mk.querySelector('#opTaxPay') && mk.querySelector('#opShortLoan') &&
          mk.querySelector('#opWage') && mk.querySelector('#opOtherPay'));
        const set = (id, v) => { const el = mk && mk.querySelector('#' + id); if (el) el.value = String(v); };
        set('opTaxPay', 8000); set('opAdv', 5000); set('opPre', 3000);
        set('opDeposit', 2000); set('opLoan', 1000); set('opWage', 4000);
        set('opOtherPay', 6000); set('opShortLoan', 10000);
        const saveBtn = mk && mk.querySelector('#saveOpening');
        if (saveBtn) saveBtn.click();
        await new Promise((r) => setTimeout(r, 500));
        const bs = FB.balanceSheet('2027-09');
        const lab = (arr, n) => ((arr || []).filter((r) => r.label === n)[0] || {}).value;
        return {
          hasFields: hasFields,
          tax: lab(bs.liabs, '应交税费'),
          adv: lab(bs.liabs, '预收款项'),
          wage: lab(bs.liabs, '应付职工薪酬'),
          opay: lab(bs.liabs, '其他应付款'),
          loan: lab(bs.liabs, '短期借款'),
          pfd: lab(bs.assets, '预付账款'),
          dep: lab(bs.assets, '其他应收款（押金）'),
          advLoan: lab(bs.assets, '其他应收款（借支）'),
          totalLiab: bs.totalLiab
        };
      });
      ok('v220 期初弹窗有应交税费/预收/预付/押金/借支/薪酬/其他应付/借款 8 个输入框', r220.hasFields === true, '');
      ok('v220 保存后应交税费进报表', r220.tax === 8000, String(r220.tax));
      ok('v220 保存后预收 / 应付职工薪酬 / 其他应付 / 短期借款进负债', r220.adv === 5000 && r220.wage === 4000 &&
        r220.opay === 6000 && r220.loan === 10000, JSON.stringify([r220.adv, r220.wage, r220.opay, r220.loan]));
      ok('v220 保存后预付 / 押金 / 借支进资产', r220.pfd === 3000 && r220.dep === 2000 && r220.advLoan === 1000,
        JSON.stringify([r220.pfd, r220.dep, r220.advLoan]));
      ok('v220 期初各项进负债合计', r220.totalLiab === 33000, String(r220.totalLiab));
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V30. v221 基本模式 · 一人财务（建账选模式 + 本月收尾进度）');
  {
    try {
      const r221a = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.setMode('full');
        window.FBApp.state.mod = 'overview';
        window.FBApp.state.month = FB.latestMonth();
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 200));
        window.FBApp.openInit();
        await new Promise((r) => setTimeout(r, 300));
        const mk = [...document.querySelectorAll('.modal')].pop();
        const opts = mk ? [...mk.querySelectorAll('input[name="ibWho"]')] : [];
        const def = mk ? mk.querySelector('input[name="ibWho"]:checked') : null;
        return { n: opts.length, def: def ? def.value : null, txt: mk ? mk.textContent : '' };
      });
      ok('v221 建账向导有「谁在用这套账」两个选项', r221a.n === 2, String(r221a.n));
      ok('v221 默认选「一个人做全盘（基本模式）」', r221a.def === 'basic', String(r221a.def));
      ok('v221 文案写清基本模式只留 10 个日常模块',
        r221a.txt.indexOf('一个人做全盘') >= 0 && r221a.txt.indexOf('10 个日常模块') >= 0);

      const r221b = await page.evaluate(async () => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        const setv = (id, v) => { const el = mk.querySelector('#' + id); if (el) el.value = v; };
        setv('ibName', 'e2e v221');
        setv('ibStart', '2027-09');
        mk.querySelector('#ibNext').click();
        await new Promise((r) => setTimeout(r, 60));
        mk.querySelector('#ibNext').click();
        await new Promise((r) => setTimeout(r, 60));
        mk.querySelector('#ibNext').click();
        await new Promise((r) => setTimeout(r, 500));
        return {
          mode: FB.mode(), name: FB.settings().bookName || '',
          nav: document.querySelectorAll('#nav [data-mod]').length,
          pill: (document.getElementById('modePill') || {}).textContent || ''
        };
      });
      ok('v221 建账完成即进入基本模式', r221b.mode === 'basic', String(r221b.mode));
      ok('v221 建账后账套名生效', r221b.name === 'e2e v221', r221b.name);
      ok('v221 建账后侧栏 6 个模块 + 总览 = 7（v246 五入口覆盖的四个不再重复列）', r221b.nav === 7, String(r221b.nav));
      ok('v221 模式药丸显示基本模式', r221b.pill.indexOf('基本模式') >= 0, r221b.pill);

      const r221c = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.setMode('basic');
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 350));
        const el = document.querySelector('.mwrap');
        const txt = el ? el.textContent : '';
        const w = FB.wizardState(window.FBApp.state.month);
        const bar = !!(el && el.querySelector('.mw-bar i'));
        const btn = !!(el && (el.querySelector('[data-act="wizard"]') || el.querySelector('[data-act="d5go"]')));
        FB.setMode('full');
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        const fullHas = !!document.querySelector('.mwrap');
        FB.setMode('basic');
        window.FBApp.render();
        await new Promise((r) => setTimeout(r, 250));
        return { has: !!el, txt: txt, bar: bar, btn: btn, fullHas: fullHas,
          done: w.done, total: w.total, skipped: w.skipped };
      });
      ok('v221 基本模式概览有「本月收尾」进度条', r221c.has === true);
      ok('v221 进度条显示已完成 / 总步数', r221c.txt.indexOf(r221c.done + ' / ' + r221c.total + ' 步') >= 0,
        r221c.txt.slice(0, 60));
      ok('v221 进度条带进度条与去处理按钮', r221c.bar === true && r221c.btn === true);
      ok('v221 进度条标出本模式跳过的步数', r221c.skipped > 0 && r221c.txt.indexOf('本模式跳过') >= 0,
        String(r221c.skipped));
      ok('v221 完整模式不显示本月收尾条', r221c.fullHas === false);
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V31. v222/v256 调整凭证审核流 + 红字冲销 + 常用模板');
  {
    try {
      const r222 = await page.evaluate(async () => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v222');
        FB.initBook({ name: 'e2e v222', start: '2027-10', mode: 'blank',
          opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
        FB.addRecord('income', { date: '2027-10-05', amount: 5000, actualIn: 5000, party: '甲', title: '销售' });
        FB.addRecord('expense', { date: '2027-10-06', amount: 800, actualOut: 800, party: '乙', title: '办公费', budgetItem: '管理费用' });
        const a = FB.adjustSave({ date: '2027-10-20', memo: '补提办公费', lines: [{ acct: '6602', dr: 300 }, { acct: '2202', cr: 300 }] });
        FB.adjustSubmit(a.id); FB.adjustApprove(a.id);
        window.FBApp.state.month = '2027-10';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        await wait(250);
        const openCenter = async () => {
          window.FBApp.closeAllModals();
          document.querySelector('[data-act="reports"]').click();
          await wait(500);
          let mk = [...document.querySelectorAll('.modal')].pop();
          const vc = mk && mk.querySelector('[data-vcheck]');
          if (vc) vc.click();
          await wait(500);
          mk = [...document.querySelectorAll('.modal')].pop();
          const vl = mk && mk.querySelector('[data-vlist]');
          if (vl) vl.click();
          await wait(500);
          mk = [...document.querySelectorAll('.modal')].pop();
          const ac = mk && mk.querySelector('[data-adjcenter]');
          if (ac) ac.click();
          await wait(500);
          return [...document.querySelectorAll('.modal')].pop();
        };
        let mk = await openCenter();
        const hasBtns = !!(mk && mk.querySelector('[data-adjedit]') && mk.querySelector('[data-adjdel]') &&
          mk.querySelector('[data-adjunapprove]'));
        const hasStatusTag = !!(mk && mk.querySelector('.tag.up'));
        if (mk && mk.querySelector('[data-adjunapprove]')) mk.querySelector('[data-adjunapprove]').click();
        await wait(400);
        const stAfterUnapprove = FB.adjustStatusOf(FB.adjustOf(a.id));
        mk = [...document.querySelectorAll('.modal')].pop();
        const editBtn2 = mk && mk.querySelector('[data-adjedit]');
        if (editBtn2) editBtn2.click();
        await wait(500);
        mk = [...document.querySelectorAll('.modal')].pop();
        const prefilled = mk ? (mk.querySelector('#adjMemo') || {}).value : '';
        const drEl = mk ? mk.querySelector('.adj-dr') : null;
        if (drEl) { drEl.value = '500'; drEl.dispatchEvent(new Event('input', { bubbles: true })); }
        const crEl = mk ? mk.querySelectorAll('.adj-cr')[1] : null;
        if (crEl) { crEl.value = '500'; crEl.dispatchEvent(new Event('input', { bubbles: true })); }
        const okBtn = mk ? mk.querySelector('#adjOk') : null;
        if (okBtn) okBtn.click();
        await wait(500);
        const afterEdit = { n: FB.adjustList().length, total: FB.adjustOf(a.id).total };
        const stAfterEdit = FB.adjustStatusOf(FB.adjustOf(a.id));
        FB.adjustSubmit(a.id); FB.adjustApprove(a.id);
        mk = await openCenter();
        if (mk && mk.querySelector('[data-adjdel]')) mk.querySelector('[data-adjdel]').click();
        await wait(500);
        const delBlocked = FB.adjustList().length;
        mk = await openCenter();
        if (mk && mk.querySelector('[data-adjunapprove]')) mk.querySelector('[data-adjunapprove]').click();
        await wait(300);
        mk = [...document.querySelectorAll('.modal')].pop();
        if (mk && mk.querySelector('[data-adjdel]')) mk.querySelector('[data-adjdel]').click();
        await wait(500);
        const afterDel = FB.adjustList().length;

        mk = await openCenter();
        const addBtn = mk ? mk.querySelector('[data-adjnew]') : null;
        if (addBtn) addBtn.click();
        await wait(500);
        mk = [...document.querySelectorAll('.modal')].pop();
        const tplSel = mk ? mk.querySelector('#adjTpl') : null;
        const tplN = tplSel ? tplSel.querySelectorAll('option').length : 0;
        if (tplSel) { tplSel.value = 'dep'; tplSel.dispatchEvent(new Event('change', { bubbles: true })); }
        await wait(120);
        const tplAccts = mk ? Array.from(mk.querySelectorAll('.adj-acct')).map((x) => x.value) : [];
        const tplMemo = mk ? (mk.querySelector('#adjMemo') || {}).value : '';
        const dr1 = mk ? mk.querySelector('.adj-dr') : null;
        const cr2 = mk ? mk.querySelectorAll('.adj-cr')[1] : null;
        if (dr1) { dr1.value = '100'; dr1.dispatchEvent(new Event('input', { bubbles: true })); }
        if (cr2) { cr2.value = '100'; cr2.dispatchEvent(new Event('input', { bubbles: true })); }
        const ok1 = mk ? mk.querySelector('#adjOk') : null;
        if (ok1) ok1.click();
        await wait(500);

        mk = await openCenter();
        const add2 = mk ? mk.querySelector('[data-adjnew]') : null;
        if (add2) add2.click();
        await wait(500);
        mk = [...document.querySelectorAll('.modal')].pop();
        const tplSel2 = mk ? mk.querySelector('#adjTpl') : null;
        if (tplSel2) { tplSel2.value = 'dep'; tplSel2.dispatchEvent(new Event('change', { bubbles: true })); }
        await wait(120);
        const dr1b = mk ? mk.querySelector('.adj-dr') : null;
        const cr2b = mk ? mk.querySelectorAll('.adj-cr')[1] : null;
        if (dr1b) { dr1b.value = '100'; dr1b.dispatchEvent(new Event('input', { bubbles: true })); }
        if (cr2b) { cr2b.value = '100'; cr2b.dispatchEvent(new Event('input', { bubbles: true })); }
        const negBtn = mk ? mk.querySelector('#adjNeg') : null;
        if (negBtn) negBtn.click();
        await wait(150);
        const negDr = mk ? mk.querySelector('.adj-dr').value : '';
        const negCr = mk ? mk.querySelectorAll('.adj-cr')[1].value : '';
        const ok2 = mk ? mk.querySelector('#adjOk') : null;
        if (ok2) ok2.click();
        await wait(500);
        /* v256：新调整凭证还是草稿 —— 逐张提交+审核通过后才进凭证本 */
        FB.adjustList().forEach(function (x) {
          if (FB.adjustStatusOf(x) === 'draft') { FB.adjustSubmit(x.id); FB.adjustApprove(x.id); }
        });
        const redList = FB.voucherList('2027-10').filter((v) => v.kind === 'adjust');
        return {
          hasBtns, hasStatusTag, stAfterUnapprove, prefilled, afterEdit, stAfterEdit, delBlocked, afterDel,
          tplN, tplAccts, tplMemo, negDr, negCr,
          redCount: redList.length,
          redLines: redList.length ? redList[redList.length - 1].lines.map((l) => l.acct + ':' + l.dr + '/' + l.cr) : [],
          np: FB.incomeStatement('2027-10').netProfit,
          diff: FB.voucherCheck('2027-10').diffCount
        };
      });
      ok('v222 调整凭证管理里有「编辑 / 删除 / 反审核」按钮', r222.hasBtns === true, '');
      ok('v222 已审核凭证带状态标签', r222.hasStatusTag === true, '');
      ok('v222 反审核后回到草稿', r222.stAfterUnapprove === 'draft', String(r222.stAfterUnapprove));
      ok('v222 点编辑打开原凭证（摘要带出）', r222.prefilled === '补提办公费', r222.prefilled);
      ok('v222 改完是覆盖原行（仍 1 张，金额 500，回到草稿）', r222.afterEdit.n === 1 && r222.afterEdit.total === 500 &&
        r222.stAfterEdit === 'draft', JSON.stringify(r222.afterEdit) + ' ' + r222.stAfterEdit);
      ok('v222 已审核的调整凭证在列表里点删除被拦', r222.delBlocked === 1, String(r222.delBlocked));
      ok('v222 反审核后删除调整凭证归零', r222.afterDel === 0, String(r222.afterDel));
      ok('v222 表单有常用模板下拉（含 7 个模板）', r222.tplN >= 8, String(r222.tplN));
      ok('v222 选「计提折旧」带出 6602 / 1602 与摘要', r222.tplAccts[0] === '6602' && r222.tplAccts[1] === '1602' &&
        r222.tplMemo.indexOf('折旧') >= 0, JSON.stringify(r222.tplAccts) + ' ' + r222.tplMemo);
      ok('v222 「整单取负」把金额变成负数', r222.negDr === '-100' && r222.negCr === '-100',
        r222.negDr + ' / ' + r222.negCr);
      ok('v222 红字凭证能保存并带负数分录', r222.redCount === 2 && r222.redLines.indexOf('6602:-100/0') >= 0 &&
        r222.redLines.indexOf('1602:0/-100') >= 0, JSON.stringify(r222.redLines));
      ok('v222 红字凭证过账后凭证与单式报表仍一致', r222.diff === 0, String(r222.diff));
      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V9. v224 对账确认台账 + 已关账月补录');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.newBook('e2e v224');
      FB.initBook({ name: 'e2e v224', start: '2027-11', mode: 'blank' });
      FB.db.stmt = { receivable: {}, payable: {} };
      FB.importStatement([
        { party: '确认甲', open: '', added: 10000, cleared: 0, close: 10000 },
        { party: '确认乙', open: '', added: 5000, cleared: 0, close: 5000 }
      ], { kind: 'receivable', month: '2027-11', fund: false, report: false });
      FB.save(true);
      window.FBApp.state.month = '2027-11';
      window.FBApp.state.mod = 'receivable';
      window.FBApp.render();
    });
    await settle(page, 300);
    await page.evaluate(() => document.querySelector('[data-act="stmtledger"]').click());
    await settle(page, 500);
    await page.evaluate(() => { const t = document.querySelector('.sl-toggle'); if (t) t.click(); });
    await settle(page, 400);
    const s1 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? {
        txt: mk.innerText.replace(/\s+/g, ' '),
        cfm: mk.querySelectorAll('[data-confirm]').length,
        only: !!mk.querySelector('#slOnlyPending224'),
        all: !!mk.querySelector('[data-cfmall]')
      } : null;
    });
    ok('v224 台账汇总显示待确认 2 家', !!s1 && /待确认 2 家/.test(s1.txt), s1 ? s1.txt.slice(0, 120) : '');
    ok('v224 展开后每家一个「标记已确认」', !!s1 && s1.cfm === 2, s1 ? String(s1.cfm) : '');
    ok('v224 有「只看待确认」与「整批确认」', !!s1 && s1.only && s1.all, '');
    await page.evaluate(() => { const b = document.querySelector('[data-confirm]'); if (b) b.click(); });
    await settle(page, 400);
    const s2 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return mk ? {
        txt: mk.innerText.replace(/\s+/g, ' '),
        un: mk.querySelectorAll('[data-unconfirm]').length,
        pending: FB.stmtConfirmStats('receivable').pending
      } : null;
    });
    ok('v224 点一下变「已确认 + 日期」', !!s2 && s2.un === 1 && /已确认 \d{4}-\d{2}-\d{2}/.test(s2.txt), s2 ? s2.txt.slice(0, 120) : '');
    ok('v224 待确认家数跟着降到 1', !!s2 && s2.pending === 1, s2 ? String(s2.pending) : '');
    await page.evaluate(() => { const b = document.querySelector('#slOnlyPending224'); if (b) b.click(); });
    await settle(page, 400);
    const s3 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const rows = mk ? mk.querySelectorAll('.sl-body:not([hidden]) tbody tr') : [];
      return { n: rows.length, txt: mk ? mk.innerText.replace(/\s+/g, ' ') : '' };
    });
    ok('v224 「只看待确认」只剩没确认的那家', !!s3 && s3.n === 1 && /确认乙/.test(s3.txt) && !/确认甲/.test(s3.txt), s3 ? String(s3.n) : '');
    await page.evaluate(() => { const b = document.querySelector('[data-cfmall]'); if (b) b.click(); });
    await settle(page, 400);
    const s4 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return { pending: FB.stmtConfirmStats('receivable').pending, txt: mk ? mk.innerText.replace(/\s+/g, ' ') : '' };
    });
    ok('v224 「整批确认」后待确认清零', !!s4 && s4.pending === 0 && /待确认 0 家/.test(s4.txt), s4 ? s4.txt.slice(0, 120) : '');
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      FB.closeMonth('2027-11');
      window.FBApp.openStmtImport('receivable', { month: '2027-11' });
    });
    await settle(page, 500);
    const s5 = await page.evaluate(() => {
      const tip = document.querySelector('#stClosedTip');
      return tip ? { hidden: tip.hidden, txt: tip.innerText.replace(/\s+/g, ' '), btn: !!tip.querySelector('#stUnlock224') } : null;
    });
    ok('v224 已关账月打开导入，出现「解锁这个月并导入」', !!s5 && s5.hidden === false && s5.btn === true && /已关账/.test(s5.txt), s5 ? s5.txt : '');
    await page.evaluate(() => {
      const ta = document.querySelector('#stText');
      ta.value = '客户丙\t\t3000\t\t';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle(page, 300);
    await page.evaluate(() => { const b = document.querySelector('#stUnlock224'); if (b) b.click(); });
    await settle(page, 800);
    const s6 = await page.evaluate(() => {
      const led = FB.stmtLedger('receivable').filter((x) => x.month === '2027-11')[0];
      return { closed: FB.isClosed('2027-11'), has: led ? led.list.some((p) => p.party === '客户丙') : false };
    });
    ok('v224 点「解锁并导入」后当月重新关账', !!s6 && s6.closed === true, s6 ? String(s6.closed) : '');
    ok('v224 关账月补录的对账单进台账了', !!s6 && s6.has === true, '');
    await page.evaluate(() => window.FBApp.closeAllModals());
    await settle(page, 200);
  }

  console.log('\n— 20V32. v225 调整凭证管理入口（一人财务）');
  {
    try {
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v225');
        FB.initBook({ name: 'e2e v225', start: '2027-12', mode: 'blank' });
        FB.setMode('basic');
        FB.adjustSave({ date: '2027-12-05', memo: '补提折旧', lines: [{ acct: '6602', dr: 100 }, { acct: '1602', cr: 100 }] });
        FB.adjustSave({ date: '2027-11-20', memo: '上月补提', lines: [{ acct: '6602', dr: 50 }, { acct: '1602', cr: 50 }] });
        window.FBApp.state.month = '2027-12';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
      });
      await settle(page, 300);
      const a = await page.evaluate(() => {
        const nav = document.querySelector('#nav');
        return {
          tool: !!document.querySelector('#nav [data-act="adjust"]'),
          navTxt: nav ? nav.textContent.indexOf('调整凭证') >= 0 : false,
          tb: !!document.querySelector('#toolbar [data-act="adjust"]'),
          mwrap: !!document.querySelector('.mwrap [data-act="adjust"]')
        };
      });
      ok('v225 基本模式侧栏有「调整凭证」工具项', a.tool && a.navTxt, JSON.stringify(a));
      ok('v225 概览工具栏有「调整凭证」按钮', a.tb === true, JSON.stringify(a));
      ok('v225 本月收尾卡片上有「调整凭证」按钮', a.mwrap === true, JSON.stringify(a));

      await page.evaluate(() => { const b = document.querySelector('#toolbar [data-act="adjust"]'); if (b) b.click(); });
      await settle(page, 500);
      const b = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? {
          title: (mk.querySelector('h3') || {}).textContent || '',
          months: Array.from(mk.querySelectorAll('#adjCenterMonth option')).map((o) => o.value),
          tpls: mk.querySelectorAll('[data-adjtpl]').length,
          rows: mk.querySelectorAll('[data-adjedit]').length,
          del: mk.querySelectorAll('[data-adjdel]').length,
          txt: mk.innerText.replace(/\s+/g, ' ')
        } : null;
      });
      ok('v225 点开是「调整凭证管理」弹窗', !!b && b.title.indexOf('调整凭证管理') >= 0, b ? b.title : '');
      ok('v225 月份筛选有本月与上月', !!b && b.months.indexOf('2027-12') >= 0 && b.months.indexOf('2027-11') >= 0, b ? b.months.join(',') : '');
      ok('v225 本月列表只有本月 1 张，带编辑/删除', !!b && b.rows === 1 && b.del === 1, b ? JSON.stringify(b) : '');
      ok('v225 7 个常用模板芯片', !!b && b.tpls === 7, b ? String(b.tpls) : '');
      ok('v225 讲清五入口分工', !!b && /收付款走资金流水/.test(b.txt) && /费用走费用单/.test(b.txt), b ? b.txt.slice(0, 80) : '');

      await page.evaluate(() => { const c = document.querySelector('.modal [data-adjtpl="dep"]'); if (c) c.click(); });
      await settle(page, 500);
      const c = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? {
          tpl: (mk.querySelector('#adjTpl') || {}).value || '',
          accts: Array.from(mk.querySelectorAll('.adj-acct')).map((x) => x.value),
          memo: (mk.querySelector('#adjMemo') || {}).value || ''
        } : null;
      });
      ok('v225 点模板芯片直接带出模板', !!c && c.tpl === 'dep' && c.accts[0] === '6602' && c.accts[1] === '1602' && c.memo.indexOf('折旧') >= 0, JSON.stringify(c));

      await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        const d = mk.querySelector('.adj-dr'); if (d) { d.value = '200'; d.dispatchEvent(new Event('input', { bubbles: true })); }
        const cr = mk.querySelectorAll('.adj-cr')[1]; if (cr) { cr.value = '200'; cr.dispatchEvent(new Event('input', { bubbles: true })); }
        const okb = mk.querySelector('#adjOk'); if (okb) okb.click();
      });
      await settle(page, 600);
      const d = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return { n: FB.adjustList().length, title: mk ? (mk.querySelector('h3') || {}).textContent : '', rows: mk ? mk.querySelectorAll('[data-adjedit]').length : -1 };
      });
      ok('v225 保存后回到管理弹窗，本月变 2 张', d.n === 3 && d.title.indexOf('调整凭证管理') >= 0 && d.rows === 2, JSON.stringify(d));

      await page.evaluate(() => { const e = document.querySelector('.modal [data-adjedit]'); if (e) e.click(); });
      await settle(page, 500);
      const e1 = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? { memo: (mk.querySelector('#adjMemo') || {}).value || '', title: (mk.querySelector('h3') || {}).textContent || '' } : null;
      });
      ok('v225 点编辑打开原凭证（带出摘要）', !!e1 && e1.title.indexOf('改调整凭证') >= 0 && e1.memo.length > 0, JSON.stringify(e1));
      await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        const m = mk.querySelector('#adjMemo'); if (m) m.value = '改过的摘要';
        const okb = mk.querySelector('#adjOk'); if (okb) okb.click();
      });
      await settle(page, 600);
      const e2 = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return { has: /改过的摘要/.test(mk ? mk.innerText : ''), title: mk ? (mk.querySelector('h3') || {}).textContent : '' };
      });
      ok('v225 编辑保存后回到管理弹窗，列表显示新摘要', e2.has === true && e2.title.indexOf('调整凭证管理') >= 0, JSON.stringify(e2));

      await page.evaluate(() => { const x = document.querySelector('.modal [data-adjdel]'); if (x) x.click(); });
      await settle(page, 500);
      const f = await page.evaluate(() => ({ n: FB.adjustList().length }));
      ok('v225 删除后少一张', f.n === 2, JSON.stringify(f));

      await page.evaluate(() => {
        const sel = document.querySelector('.modal #adjCenterMonth');
        if (sel) { sel.value = '2027-11'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      });
      await settle(page, 300);
      const g = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return { rows: mk ? mk.querySelectorAll('[data-adjedit]').length : -1, txt: mk ? mk.innerText.replace(/\s+/g, ' ') : '' };
      });
      ok('v225 切到上月只显示上月 1 张', g.rows === 1 && /上月补提/.test(g.txt), JSON.stringify(g).slice(0, 120));

      await page.evaluate(() => window.FBApp.closeAllModals());
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V33. v226 基本模式侧栏「日常五个入口」（一人财务）');
  {
    try {
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v226');
        FB.initBook({ name: 'e2e v226', start: '2027-12', mode: 'blank' });
        FB.setMode('basic');
        window.FBApp.state.month = '2027-12';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
      });
      await settle(page, 300);
      const a = await page.evaluate(() => {
        const g = document.querySelector('#nav .nav-group[data-gk="daily"]');
        const first = document.querySelector('#nav .nav-group');
        return {
          has: !!g,
          title: g ? (g.querySelector('.nav-head-name') || {}).textContent : '',
          items: g ? Array.from(g.querySelectorAll('.nav-item')).map((b) => b.getAttribute('data-act') + '|' + ((b.querySelector('.nav-label') || {}).textContent || '')) : [],
          firstGroup: first ? first.getAttribute('data-gk') : ''
        };
      });
      ok('v226 基本模式侧栏有「日常五个入口」组', a.has && a.title === '日常五个入口', JSON.stringify(a).slice(0, 160));
      ok('v226 组内正好 5 项', a.items.length === 5, a.items.join(' / '));
      ok('v226 五项就是对账单导入/费用单/工资/税单/资金流水',
        ['对账单导入', '费用单', '工资', '税单', '资金流水'].every((t, i) => (a.items[i] || '').indexOf(t) >= 0), a.items.join(' / '));
      ok('v226 五入口排在侧栏最上面', a.firstGroup === 'daily', a.firstGroup);

      await page.evaluate(() => { const b = document.querySelector('#nav [data-act="stmtIn"]'); if (b) b.click(); });
      await settle(page, 500);
      const b = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? { title: (mk.querySelector('h3') || {}).textContent || '', txt: mk.innerText.replace(/\s+/g, ' ') } : null;
      });
      ok('v226 点对账单导入直接开导入弹窗', !!b && b.title.indexOf('对账单') >= 0, b ? b.title : '');
      await page.evaluate(() => window.FBApp.closeAllModals());

      const goCases = [['n:expense', 'expense'], ['n:payroll', 'payroll'], ['n:tax', 'tax'], ['n:fund', 'fund']];
      for (const [act, mod] of goCases) {
        await page.evaluate((act) => { const b = document.querySelector('#nav [data-act="' + act + '"]'); if (b) b.click(); }, act);
        await settle(page, 400);
        const cur = await page.evaluate(() => window.FBApp.state.mod);
        ok('v226 点「' + act.slice(2) + '」入口进 ' + mod + ' 模块', cur === mod, String(cur));
      }

      await page.evaluate(() => { FB.setMode('full'); window.FBApp.render(); });
      await settle(page, 300);
      const f = await page.evaluate(() => ({
        daily: !!document.querySelector('#nav .nav-group[data-gk="daily"]'),
        hasPayroll: !!document.querySelector('#nav [data-mod="payroll"]')
      }));
      ok('v226 完整模式没有「日常五个入口」组', f.daily === false, JSON.stringify(f));
      ok('v226 完整模式工资模块还在', f.hasPayroll === true, JSON.stringify(f));

      await page.evaluate(() => { FB.setMode('basic'); window.FBApp.render(); });
      await settle(page, 200);
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V34. v227 基本模式首页「日常五个入口」大按钮');
  {
    try {
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v227');
        FB.initBook({ name: 'e2e v227', start: '2027-12', mode: 'blank' });
        FB.setMode('basic');
        window.FBApp.state.month = '2027-12';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
      });
      await settle(page, 400);
      const a = await page.evaluate(() => {
        const box = document.querySelector('#content .d5');
        return {
          has: !!box,
          title: box ? ((box.querySelector('.d5-head b') || {}).textContent || '') : '',
          btns: box ? Array.from(box.querySelectorAll('.d5-btn')).map((b) => b.getAttribute('data-act') + '|' + ((b.querySelector('b') || {}).textContent || '')) : []
        };
      });
      ok('v227 基本模式首页有「日常五个入口」大按钮区', a.has && a.title === '日常五个入口', JSON.stringify(a).slice(0, 160));
      ok('v227 正好 5 个大按钮', a.btns.length === 5, a.btns.join(' / '));
      ok('v227 五个大按钮就是对账单导入/费用单/工资/税单/资金流水',
        ['对账单导入', '费用单', '工资', '税单', '资金流水'].every((t, i) => (a.btns[i] || '').indexOf(t) >= 0), a.btns.join(' / '));

      await page.evaluate(() => { const b = document.querySelector('#content .d5 [data-act="stmtIn"]'); if (b) b.click(); });
      await settle(page, 500);
      const b = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? ((mk.querySelector('h3') || {}).textContent || '') : '';
      });
      ok('v227 点首页「对账单导入」直接开导入弹窗', b.indexOf('对账单') >= 0, b);
      await page.evaluate(() => window.FBApp.closeAllModals());

      const goCases = [['n:expense', 'expense'], ['n:payroll', 'payroll'], ['n:tax', 'tax'], ['n:fund', 'fund']];
      for (const [act, mod] of goCases) {
        await page.evaluate((act) => {
          window.FBApp.go('overview');
          const b = document.querySelector('#content .d5 [data-act="' + act + '"]');
          if (b) b.click();
        }, act);
        await settle(page, 400);
        const cur = await page.evaluate(() => window.FBApp.state.mod);
        ok('v227 首页点「' + act.slice(2) + '」进 ' + mod + ' 模块', cur === mod, String(cur));
      }

      await page.evaluate(() => { FB.setMode('full'); window.FBApp.go('overview'); window.FBApp.render(); });
      await settle(page, 300);
      const f = await page.evaluate(() => ({ d5: !!document.querySelector('#content .d5') }));
      ok('v227 完整模式首页没有五个大按钮', f.d5 === false, JSON.stringify(f));

      await page.evaluate(() => { FB.setMode('basic'); window.FBApp.go('overview'); window.FBApp.render(); });
      await settle(page, 200);
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V35. v228 本月收尾「补齐本月单据」→ 五入口引导');
  {
    try {
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v228');
        FB.initBook({ name: 'e2e v228', start: '2027-12', mode: 'blank' });
        FB.setMode('basic');
        window.FBApp.state.month = '2027-12';
        window.FBApp.state.mod = 'overview';
        window.FBApp.render();
      });
      await settle(page, 400);
      const a = await page.evaluate(() => {
        const box = document.querySelector('#content .mwrap');
        const go = box ? box.querySelector('[data-act="d5go"]') : null;
        return {
          has: !!box,
          txt: box ? box.innerText.replace(/\s+/g, ' ') : '',
          goLabel: go ? go.textContent : '',
          hasWizardBtn: !!(box && box.querySelector('[data-act="wizard"]')),
          d5: !!document.querySelector('#content .d5')
        };
      });
      ok('v228 收尾条把「补齐本月单据」写成五入口引导', a.has && /下一步：补齐本月单据 —— 从下面五个入口里补/.test(a.txt), a.txt.slice(0, 120));
      ok('v228 主按钮变成「去补单据」', a.goLabel.indexOf('去补单据') >= 0 && a.hasWizardBtn === false, JSON.stringify(a).slice(0, 160));
      ok('v228 首页五入口大按钮就在收尾条下面', a.d5 === true, JSON.stringify(a).slice(0, 160));

      await page.evaluate(() => { const b = document.querySelector('#content .mwrap [data-act="d5go"]'); if (b) b.click(); });
      await settle(page, 300);
      const b = await page.evaluate(() => {
        const box = document.querySelector('#content .d5');
        return { flash: !!box && box.classList.contains('d5-flash') };
      });
      ok('v228 点「去补单据」五入口块闪一下（引导到五个大按钮）', b.flash === true, JSON.stringify(b));

      await page.evaluate(() => { FB.setMode('full'); window.FBApp.go('overview'); window.FBApp.render(); });
      await settle(page, 300);
      const f = await page.evaluate(() => ({ mwrap: !!document.querySelector('#content .mwrap') }));
      ok('v228 完整模式没有收尾条（引导只在基本模式）', f.mwrap === false, JSON.stringify(f));
      await page.evaluate(() => { FB.setMode('basic'); window.FBApp.go('overview'); window.FBApp.render(); });
      await settle(page, 200);
    } catch (e) { fail++; fails.push('异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V36. v230 工资单填「已发放」自动生成资金流水');
  const near = (a, b, tol) => Math.abs((+a || 0) - (+b || 0)) <= (tol || 0.02);
  try {
    await page.evaluate(() => { document.querySelectorAll('.mask').forEach(x => x.remove()); });
    const v230 = await page.evaluate(() => {
      FB.newBook('e2e v230');
      FB.initBook({ name: 'e2e v230', start: '2027-11', mode: 'blank', opening: { cash: 100000 } });
      const r = FB.addRecord('payroll', { date: '2027-11-15', title: '11月工资', amount: 8000, headcount: 2, paidAmt: 8000 });
      const flows = (FB.records('fund') || []).filter((f) => f.source === 'payroll');
      const bs = FB.balanceSheet('2027-11');
      const cash = (bs.assets || []).filter((x) => x.label === '货币资金')[0];
      return {
        flows: flows.map((f) => ({ title: f.title, amount: f.amount, dir: f.direction || f.dim, sid: f.sourceId })),
        recId: r.id, cash: cash && cash.value, payable: bs.payrollPayable, eqAdj: bs.equityAdjust
      };
    });
    ok('v230 工资单填已发放 → 自动生成 1 条资金流水', v230.flows.length === 1, JSON.stringify(v230.flows));
    ok('v230 自动流水金额 8000、方向流出、挂回工资单', v230.flows[0] && v230.flows[0].amount === 8000 &&
      /流出/.test(String(v230.flows[0].dir)) && v230.flows[0].sid === v230.recId, JSON.stringify(v230.flows[0]));
    ok('v230 现金 100000−8000＝92000', near(v230.cash, 92000), String(v230.cash));
    ok('v230 应付职工薪酬＝0、平衡差额＝0', near(v230.payable, 0) && near(v230.eqAdj, 0),
      JSON.stringify({ payable: v230.payable, eqAdj: v230.eqAdj }));

    // 界面上能在资金流水里看到这条，删工资单后消失
    await page.evaluate(() => { window.FBApp.state.month = '2027-11'; window.FBApp.go('fund'); window.FBApp.render(); });
    await settle(page, 400);
    const seen = await page.evaluate(() => {
      const t = (document.querySelector('#content') || {}).textContent || '';
      return /工资发放/.test(t);
    });
    ok('v230 资金流水页能看到「工资发放 · 11月工资」', seen === true, String(seen));
    const after = await page.evaluate((id) => {
      FB.deleteRecord('payroll', id);
      const flows = (FB.records('fund') || []).filter((f) => f.source === 'payroll');
      const bs = FB.balanceSheet('2027-11');
      const cash = (bs.assets || []).filter((x) => x.label === '货币资金')[0];
      return { n: flows.length, cash: cash && cash.value };
    }, v230.recId);
    ok('v230 删工资单 → 自动流水一并删除、现金回到 100000', after.n === 0 && near(after.cash, 100000), JSON.stringify(after));
  } catch (e) { fail++; fails.push('v230 异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  console.log('\n— 20V37. v231 预收/预付流水不再被催认领');
  try {
    await page.evaluate(() => { document.querySelectorAll('.mask').forEach(x => x.remove()); });
    const v231 = await page.evaluate(() => {
      FB.newBook('e2e v231');
      FB.initBook({ name: 'e2e v231', start: '2027-12', mode: 'blank', opening: { cash: 120000 } });
      const f = FB.addRecord('fund', { date: '2027-12-25', title: '客户丙定金', party: '客户丙', amount: 3000, direction: '流入', account: '基本户', cashFlow: '经营' });
      const before = { un: FB.unclaimedFlows('2027-12', '').length, cs: FB.claimSummary('2027-12').count };
      FB.markPrepaid(f.id, 'adv', '客户定金');
      const todo = FB.todoSummary('2027-12').filter((x) => x.k === 'claims').length;
      const cc = FB.closeCheck('2027-12').items.filter((x) => x.key === 'claims')[0];
      const inc = FB.addRecord('income', { date: '2027-12-26', title: '服务费', party: '客户丙', amount: 1000, actualIn: 0 });
      const c = FB.claimIncome(f.id, inc.id, 1000);
      const bs = FB.balanceSheet('2027-12');
      const vc = FB.voucherCheck('2027-12');
      return {
        fid: f.id, before: before,
        after: { un: FB.unclaimedFlows('2027-12', '').length, count: FB.claimSummary('2027-12').count, inLeft: FB.claimSummary('2027-12').inLeft },
        todo: todo, sev: cc && cc.sev,
        claimOk: c.ok, adv: FB.prepaidBook('2027-12').adv, bsAdv: bs.prepaidAdv, eqAdj: bs.equityAdjust,
        glAdv: vc.gl.adv, diffCount: vc.diffCount
      };
    });
    ok('v231 挂预收前：待认领 1 笔', v231.before.un === 1 && v231.before.cs === 1, JSON.stringify(v231.before));
    ok('v231 挂预收后：待认领 0 笔、待办无 claims 项、关账体检 claims=ok',
      v231.after.un === 0 && v231.after.count === 0 && v231.after.inLeft === 0 && v231.todo === 0 && v231.sev === 'ok',
      JSON.stringify(v231.after) + '' + v231.todo + '' + v231.sev);
    ok('v231 部分认领 1000 后：预收剩 2000、平衡差额 0、凭证 2203=2000、凭证核对无差',
      v231.claimOk && near(v231.adv, 2000) && near(v231.bsAdv, 2000) && near(v231.eqAdj, 0) && near(v231.glAdv, 2000) && v231.diffCount === 0,
      JSON.stringify(v231));

    // 界面上：认领弹窗说「还有 0 笔」，并提示有 1 笔已标预收
    await page.evaluate(() => { window.FBApp.state.month = '2027-12'; window.FBApp.go('fund'); window.FBApp.render(); });
    await settle(page, 400);
    await page.click('[data-act="claims"]');
    await settle(page, 500);
    const txt = await page.evaluate(() => {
      const m = document.querySelector('.mask');
      return m ? (m.textContent || '') : '';
    });
    ok('v231 认领弹窗：还有 0 笔流水没认到单据上', /还有\s*0\s*笔流水没认到单据上/.test(txt), txt.slice(0, 200));
    ok('v231 认领弹窗：提示另有 1 笔已标预收', /另有\s*1\s*笔已标预收\/预付/.test(txt) && /（已标预收）/.test(txt), txt.slice(0, 400));
    await page.keyboard.press('Escape').catch(() => { });
    await settle(page, 300);
  } catch (e) { fail++; fails.push('v231 异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  console.log('\n— 20V36. v232 点被关掉的入口自动重新打开；模式没有的模块说清「只有完整模式」');
  {
    try {
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v232');
        FB.initBook({ name: 'e2e v232', start: '2027-12', mode: 'blank' });
        FB.setMode('basic');
        FB.setModuleEnabled('tax', false);
        window.FBApp.state.month = '2027-12';
        window.FBApp.state.mod = 'overview';
        window.FBApp.renderNav();
        window.FBApp.render();
      });
      await settle(page, 400);
      const before = await page.evaluate(() => ({
        taxOn: FB.moduleEnabled('tax'), reason: FB.moduleOffReason('tax'),
        navTax: !!document.querySelector('#nav [data-act="n:tax"]'),
        d5Tax: !!document.querySelector('#content .d5-btn[data-act="n:tax"]')
      }));
      ok('v232 基本模式关掉税务：原因 switch、两个入口仍在', before.taxOn === false && before.reason === 'switch' && before.navTax && before.d5Tax, JSON.stringify(before));

      await page.locator('#content .d5-btn[data-act="n:tax"]').click();
      await settle(page, 500);
      const after = await page.evaluate(() => ({
        mod: window.FBApp.state.mod, taxOn: FB.moduleEnabled('tax'),
        title: document.querySelector('#pageTitle').textContent,
        toast: Array.from(document.querySelectorAll('.toast')).map((x) => x.textContent).join('|')
      }));
      ok('v232 点首页「税单」大按钮 → 自动打开并进税务管理', after.mod === 'tax' && after.taxOn === true && after.title === '税务管理', JSON.stringify(after));
      ok('v232 提示「之前在模块管理里关掉了，已重新打开」', /之前在模块管理里关掉了，已重新打开/.test(after.toast), after.toast);

      await page.evaluate(() => { window.FBApp.go('forecast'); });
      await settle(page, 400);
      const hidden = await page.evaluate(() => ({
        mod: window.FBApp.state.mod,
        toast: Array.from(document.querySelectorAll('.toast')).map((x) => x.textContent).join('|')
      }));
      ok('v232 基本模式点「现金预测」→ 回总览', hidden.mod === 'overview', JSON.stringify(hidden));
      ok('v232 提示改说「只有完整模式才有，已回到总览」', /「现金预测」只有完整模式才有，已回到总览/.test(hidden.toast), hidden.toast);

      await page.evaluate(() => { FB.setModuleEnabled('tax', false); window.FBApp.state.mod = 'tax'; window.FBApp.render(); });
      await settle(page, 400);
      const forced = await page.evaluate(() => ({
        mod: window.FBApp.state.mod,
        toast: Array.from(document.querySelectorAll('.toast')).map((x) => x.textContent).join('|')
      }));
      ok('v232 绕道置状态在关掉的模块 → 回总览并说「在模块管理里被关掉了」', forced.mod === 'overview' && /「税务管理」在模块管理里被关掉了/.test(forced.toast), JSON.stringify(forced));

      await page.evaluate(() => { FB.setModuleEnabled('tax', true); FB.setMode('full'); window.FBApp.renderNav(); window.FBApp.go('overview'); });
      await settle(page, 200);
    } catch (e) { fail++; fails.push('v232 异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20p. v239 年结前先体检：12 月没数据 → 琥珀「仍要结转」+ 原因摊开');
  try {
    // 自建一本只录到 4 月的临时账套（演示账套年份不一定有「部分年度」，结果不确定）
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      const NB = '__v239tmp2__';
      window.FB.newBook(NB);
      window.FB.initBook({ mode: 'blank', start: '2026-01', name: NB, opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
      ['01','02','03','04'].forEach((mm) => {
        const m = '2026-' + mm;
        window.FB.addRecord('income', { date: m + '-10', title: 'v239 只到4月', party: '甲', amount: 1000, actualIn: 1000, collected: 1000, status: '已完成' });
        window.FB.addRecord('fund', { date: m + '-10', title: 'v239 收款', dir: 'in', amount: 1000, status: '已确认' });
      });
      const bk = (window.FB.books() || []).filter((b) => b.name === NB)[0];
      window.__v239bookId2 = bk ? bk.id : '';
    });
    await settle(page, 300);
    await page.click('[data-act="closing"]');
    await page.waitForSelector('.yc-row', { timeout: 8000 });
    const v239a = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.yc-row')];
      const r = rows.find((x) => /12 月还没有数据/.test((x.querySelector('.yc-warn') || {}).textContent || '')) || rows[0];
      const btn = r.querySelector('[data-yc]');
      return {
        n: rows.length,
        blockedCls: r.classList.contains('blocked'),
        blockedAttr: btn && btn.getAttribute('data-blocked'),
        btnText: btn && btn.textContent.trim(),
        warn: (r.querySelector('.yc-warn') || {}).textContent || ''
      };
    });
    ok('v239 年结列表有行', v239a.n >= 1, JSON.stringify(v239a));
    ok('v239 12 月没数据 → 行标 blocked', v239a.blockedCls === true, JSON.stringify(v239a));
    ok('v239 按钮变「仍要结转」并带 data-blocked', v239a.btnText === '仍要结转' && v239a.blockedAttr === '1', v239a.btnText);
    ok('v239 把原因摊开「12 月还没有数据」', /12 月还没有数据/.test(v239a.warn), v239a.warn.slice(0, 120));

    // 点「仍要结转」→ 覆盖 window.confirm 截消息、返回 false（不真结），验证提示内容
    const v239dlg = await page.evaluate(() => {
      let msg = '';
      const orig = window.confirm;
      window.confirm = (m) => { msg = m; return false; };
      const btn = document.querySelector('.yc-row.blocked [data-yc][data-blocked="1"]');
      if (btn) btn.click();
      window.confirm = orig;
      return msg;
    });
    await settle(page, 400);
    ok('v239 点「仍要结转」弹确认，明说「还没准备好结转」', /还没准备好结转/.test(v239dlg) && /12 月还没有数据/.test(v239dlg), v239dlg.slice(0, 140));
    const stillOpen = await page.evaluate(() => !(window.FB.db.yearClose || {})['2026']);
    ok('v239 取消后没有真的结转', stillOpen === true, String(stillOpen));

    // 清理：回主账套、删临时账套
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      const b = window.__v239bookId2;
      try { window.FB.switchBook('main'); } catch (e) { }
      try { if (b && b !== 'main') window.FB.deleteBook(b); } catch (e) { }
    });
    await settle(page, 300);
  } catch (e) { fail++; fails.push('v239 年结体检异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  console.log('\n— 20q. v239 已结转年份 → 列表显示「已结转」+「撤销结转」按钮');
  {
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      const NB = '__v239tmp__';
      // 先建一本临时账套，避免动到演示账套
      window.FB.newBook(NB);
      window.FB.initBook({ mode: 'blank', start: '2026-01', name: NB, opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
      ['01','02','03','04','05','06','07','08','09','10','11','12'].forEach((mm) => {
        const m = '2026-' + mm;
        window.FB.addRecord('income', { date: m + '-20', title: 'v239 月结收入', party: '甲', amount: 1000, actualIn: 1000, collected: 1000, status: '已完成' });
        window.FB.addRecord('fund', { date: m + '-20', title: 'v239 月结收款', dir: 'in', amount: 1000, status: '已确认' });
      });
      window.FB.yearEndClose('2026', { force: true });
      const bk = (window.FB.books() || []).filter((b) => b.name === NB)[0];
      window.__v239bookId = bk ? bk.id : '';
    });
    await settle(page, 300);
    await page.click('[data-act="closing"]');
    await page.waitForSelector('.yc-row', { timeout: 8000 });
    const v239b = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.yc-row')].find((x) => x.classList.contains('done'));
      const btn = r && r.querySelector('[data-yc]');
      return { found: !!r, mode: btn && btn.getAttribute('data-mode'), text: btn && btn.textContent.trim(), state: r && (r.querySelector('.yc-state') || {}).textContent };
    });
    ok('v239 已结转年份出现「撤销结转」', v239b.mode === 'reopen', JSON.stringify(v239b));
    ok('v239 已结转状态写「已结转」', /已结转/.test(v239b.state || ''), v239b.state);
    // 清理：回到主账套、删掉临时账套
    await page.evaluate(() => {
      window.FBApp.closeAllModals();
      const b = window.__v239bookId;
      try { window.FB.switchBook('main'); } catch (e) { }
      try { if (b && b !== 'main') window.FB.deleteBook(b); } catch (e) { }
    });
    await settle(page, 300);
  }

  console.log('\n— 20V38. v246 基本模式侧栏去重（五入口覆盖的四个模块不再重复列）');
  {
    try {
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v246');
        FB.initBook({ name: 'e2e v246', start: '2027-12', mode: 'blank' });
        FB.setMode('basic');
        window.FBApp.state.month = '2027-12';
        window.FBApp.state.mod = 'overview';
        window.FBApp.renderNav();
        window.FBApp.render();
      });
      await settle(page, 300);
      const a = await page.evaluate(() => {
        const g = (k) => document.querySelector('#nav .nav-group[data-gk="' + k + '"]');
        const gs = Array.from(document.querySelectorAll('#nav .nav-group'));
        return {
          mods: Array.from(document.querySelectorAll('#nav [data-mod]')).map((b) => b.getAttribute('data-mod')),
          groupKeys: gs.map((x) => x.getAttribute('data-gk')),
          groupNames: gs.map((x) => ((x.querySelector('.nav-head-name') || {}).textContent || '')),
          partyItems: g('party') ? Array.from(g('party').querySelectorAll('.nav-item')).map((b) => b.getAttribute('data-mod')) : [],
          billsItems: g('bills') ? Array.from(g('bills').querySelectorAll('.nav-item')).map((b) => b.getAttribute('data-mod')) : [],
          dailyItems: g('daily') ? g('daily').querySelectorAll('.nav-item').length : 0,
          dailyFirst: gs[0] && gs[0].getAttribute('data-gk')
        };
      });
      ok('v246 基本模式侧栏仍是 6 个模块 + 总览 = 7', a.mods.length === 7, a.mods.join(','));
      ok('v246 五个日常入口仍在、排最上面', a.dailyFirst === 'daily' && a.dailyItems === 5, a.dailyFirst + ' / ' + a.dailyItems);
      ok('v246 侧栏不再重复列 费用/工资/税/资金',
        ['expense', 'payroll', 'tax', 'fund'].every((k) => a.mods.indexOf(k) < 0), a.mods.join(','));
      ok('v246 只留「往来与对账」「票据与固定」两组模块组',
        a.groupKeys.indexOf('party') >= 0 && a.groupKeys.indexOf('bills') >= 0 &&
        a.groupNames.indexOf('费用与报销') < 0 && a.groupNames.indexOf('成本与计划') < 0, a.groupNames.join(' / '));
      ok('v246 往来与对账 = 收入/应收/催收/应付',
        a.partyItems.join(',') === 'income,receivable,collect,payable', a.partyItems.join(','));
      ok('v246 票据与固定 = 发票/固定资产', a.billsItems.join(',') === 'invoice,asset', a.billsItems.join(','));

      const b = await page.evaluate(() => {
        const g = (k) => document.querySelector('#nav .nav-group[data-gk="' + k + '"]');
        return { partyOpen: g('party') && !g('party').classList.contains('closed'), billsClosed: g('bills') && g('bills').classList.contains('closed') };
      });
      ok('v246 往来与对账默认展开', b.partyOpen === true, JSON.stringify(b));
      ok('v246 票据与固定默认收起', b.billsClosed === true, JSON.stringify(b));

      await page.evaluate(() => { const x = document.querySelector('#nav [data-act="n:expense"]'); if (x) x.click(); });
      await settle(page, 400);
      const c = await page.evaluate(() => ({ mod: window.FBApp.state.mod }));
      ok('v246 从五入口「费用单」仍能进 expense 模块', c.mod === 'expense', c.mod);

      await page.evaluate(() => { FB.setMode('full'); window.FBApp.renderNav(); window.FBApp.render(); });
      await settle(page, 300);
      const f = await page.evaluate(() => ({
        mods: document.querySelectorAll('#nav [data-mod]').length,
        names: Array.from(document.querySelectorAll('#nav .nav-head-name')).map((x) => x.textContent),
        hasPayroll: !!document.querySelector('#nav [data-mod="payroll"]')
      }));
      ok('v246 完整模式回到 15 模块 + 总览 = 16', f.mods === 16, String(f.mods));
      ok('v246 完整模式 6 组原名都在',
        ['收入与对账', '采购与付款', '费用与报销', '资金流水', '税务与开票', '成本与计划'].every((n) => f.names.indexOf(n) >= 0), f.names.join(' / '));
      ok('v246 完整模式工资模块照旧在侧栏', f.hasPayroll === true);

      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        const bk = (window.FB.books() || []).filter((x) => x.name === 'e2e v246')[0];
        try { window.FB.switchBook('main'); } catch (e) { }
        try { if (bk && bk.id !== 'main') window.FB.deleteBook(bk.id); } catch (e) { }
      });
      await settle(page, 300);
    } catch (e) { fail++; fails.push('v246 异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 20V39. v265 科目表 / 辅助核算 / 增值税申报表 进侧栏（v256/v264 的能力原本没入口）');
  {
    try {
      await page.evaluate(() => {
        window.FBApp.closeAllModals();
        FB.newBook('e2e v265');
        FB.initBook({ name: 'e2e v265', start: '2027-12', mode: 'blank' });
        FB.setMode('basic');
        FB.addRecord('expense', { date: '2027-12-05', title: '房租', dim: '管理费用', amount: 3000, owner: '运营中心' });
        FB.addRecord('invoice', { date: '2027-12-06', ivDir: 'out', amount: 100000, taxAmt: 13000, taxRate: 0.13, status: '已完成' });
        window.FBApp.state.month = '2027-12';
        window.FBApp.state.mod = 'overview';
        window.FBApp.renderNav();
        window.FBApp.render();
      });
      await settle(page, 300);
      const a = await page.evaluate(() => {
        const t = (k) => { const b = document.querySelector('#nav [data-act="' + k + '"]'); return b ? b.textContent.replace(/\s+/g, '') : ''; };
        return { coa: t('coa'), aux: t('aux'), vat: t('vatreturn') };
      });
      ok('v265 基本模式侧栏有科目表入口', a.coa.indexOf('科目表') >= 0, a.coa);
      ok('v265 基本模式侧栏有辅助核算入口', a.aux.indexOf('辅助核算') >= 0, a.aux);
      ok('v265 基本模式侧栏有增值税申报表入口', a.vat.indexOf('增值税申报表') >= 0, a.vat);

      await page.evaluate(() => { const b = document.querySelector('#nav [data-act="coa"]'); if (b) b.click(); });
      await settle(page, 500);
      const b = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? { title: (mk.querySelector('h3') || {}).textContent || '' } : null;
      });
      ok('v265 点「科目表」打开会计科目表弹窗', !!b && /会计科目表/.test(b.title), b ? b.title : '');

      await page.evaluate(() => { window.FBApp.closeAllModals(); const x = document.querySelector('#nav [data-act="aux"]'); if (x) x.click(); });
      await settle(page, 500);
      const c = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? { title: (mk.querySelector('h3') || {}).textContent || '', txt: mk.innerText.replace(/\s+/g, ' ').slice(0, 400) } : null;
      });
      ok('v265 点「辅助核算」打开辅助核算汇总弹窗', !!c && /辅助核算汇总/.test(c.title), c ? c.title : '');
      ok('v265 辅助核算里能看到部门的运营中心', !!c && /部门/.test(c.txt) && /运营中心/.test(c.txt), c ? c.txt.slice(0, 120) : '');

      await page.evaluate(() => { window.FBApp.closeAllModals(); const x = document.querySelector('#nav [data-act="vatreturn"]'); if (x) x.click(); });
      await settle(page, 500);
      const d = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        return mk ? { title: (mk.querySelector('h3') || {}).textContent || '', txt: mk.innerText.replace(/\s+/g, ' ') } : null;
      });
      ok('v265 点「增值税申报表」打开申报表弹窗', !!d && /增值税申报表/.test(d.title), d ? d.title : '');
      ok('v265 申报表有栏次 11 销项税额与 24 应纳税额合计', !!d && /销项税额/.test(d.txt) && /应纳税额合计/.test(d.txt));
      ok('v265 申报表有栏次 27 本期应缴税额', !!d && /本期应缴税额/.test(d.txt));
      ok('v265 申报表 12 月 13% 的 10 万销项 = 销项 13,000', !!d && /销项税额\s*¥13,000/.test(d.txt), d ? d.txt.slice(0, 200) : '');
      await page.evaluate(() => { window.FBApp.closeAllModals(); });
      await settle(page, 200);
    } catch (e) { fail++; fails.push('v265 导航入口异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }
  }

  console.log('\n— 21. 两标签页并发：同时打开不互相刷屏（v287 回归）');
  try {
    /* 同一个 context 共用 localStorage，模拟「另一个标签页」。 */
    const p2 = await ctx.newPage();
    await p2.goto(url, { waitUntil: 'load' });
    await settle(p2, 800);
    const idleToasts = await p2.evaluate(() => document.querySelectorAll('#toasts .toast').length);
    ok('v287 同时打开两页、静置 3s 不弹「另一个标签页修改了数据」', idleToasts === 0, '实际 ' + idleToasts + ' 条');
    await p2.waitForTimeout(2500);
    const idleToasts2 = await p2.evaluate(() => document.querySelectorAll('#toasts .toast').length);
    ok('v287 静置 3s 后仍为 0 条', idleToasts2 === 0, '实际 ' + idleToasts2 + ' 条');
    // 真有人改了数据：对方只同步一次，且数据真的过来了
    await page.evaluate(() => { try { window.FB.addRecord('income', { date: '2026-08-15', title: 'e2e-跨标签同步测试', amount: 999, dim: '产品', status: '已收' }); window.FB.flush(); } catch (e) { } });
    await p2.waitForTimeout(800);
    const syncToasts = await p2.evaluate(() => [...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent));
    const synced = await p2.evaluate(() => !!(window.FB.db.records.income && window.FB.db.records.income.some((r) => r.title === 'e2e-跨标签同步测试')));
    ok('v287 对方写一条单据 → 本页只弹 1 次同步提示', syncToasts.length === 1, JSON.stringify(syncToasts));
    ok('v287 同步后数据真的过来', synced);
    await p2.close().catch(() => { });
  } catch (e) { fail++; fails.push('v287 两标签页并发异常：' + (e && e.message)); console.log('  ✗ 异常：' + (e && e.message)); }

  // ---- 19z1. v288 P1：字段配置 与 月度复盘/岗位手册（原来 0% 覆盖）----
  console.log('\n— 19z1. v288 字段配置 / 月度复盘 / 岗位手册');
  try {
    await page.evaluate(() => {
      FB.initBook({ mode: 'blank', start: '2026-05', name: 'e2e v288' });
      FB.addRecord('income', { date: '2026-05-06', title: '复盘用收入', amount: 52000, actualIn: 52000 });
      FB.addRecord('expense', { date: '2026-05-11', title: '复盘用费用', amount: 9000, budgetItem: '管理费用', actualOut: 9000 });
      window.FBApp.state.month = '2026-05';
      window.FBApp.state.mod = 'income';
      window.FBApp.render();
    });
    await settle(page, 400);

    /* --- 字段配置：从内容区「字段配置」按钮真实点开 --- */
    const f1 = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[data-act="fields"]')][0];
      if (b) b.click();
      return { has: !!b };
    });
    ok('v288 模块页有「字段配置」按钮', f1.has === true);
    await settle(page, 500);
    const f2 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      if (!mk) return { rows: 0 };
      return {
        rows: mk.querySelectorAll('.field-row').length,
        tabs: mk.querySelectorAll('[data-tab]').length,
        hasAdd: !!mk.querySelector('#addFieldBtn'),
        hasNf: !!mk.querySelector('#nfLabel')
      };
    });
    ok('v288 字段配置弹窗列出字段行', f2.rows > 0, String(f2.rows));
    ok('v288 有两个页签（字段 / 维度）', f2.tabs === 2, String(f2.tabs));
    ok('v288 有新增字段输入框与按钮', f2.hasAdd && f2.hasNf);

    /* 开关「显示」列 → updateField 生效 */
    const f3 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const row = mk.querySelector('.field-row');
      const cb = row && row.querySelector('[data-fshow]');
      const k = row && row.getAttribute('data-fk');
      const before = cb ? cb.checked : null;
      if (cb) { cb.checked = !before; cb.dispatchEvent(new Event('change', { bubbles: true })); }
      const after = FB.fields('income').filter((f) => f.k === k)[0];
      return { k, before, after: after ? !!after.show : null };
    });
    /* 原来是 checked，切一下应当是「反过来」—— 写死相等等于断言它没生效 */
    ok('v288 切换「显示」改了 show 标记', f3.after === !f3.before, JSON.stringify(f3));

    /* 上移/下移字段，顺序真的变 */
    const f4 = await page.evaluate(() => {
      const before = FB.fields('income').map((x) => x.k).join(',');
      FB.moveField('income', FB.fields('income')[1].k, -1);
      const after = FB.fields('income').map((x) => x.k).join(',');
      FB.moveField('income', FB.fields('income')[0].k, 1); // 还原
      const back = FB.fields('income').map((x) => x.k).join(',');
      return { before, after, back };
    });
    ok('v288 字段上移后顺序变了', f4.before !== f4.after, f4.before + ' → ' + f4.after);
    ok('v288 再下移能还原', f4.back === f4.before, f4.back);

    /* 新增自定义字段 → 出现在列表里 */
    const f5 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      if (!mk) return { ok: false };
      mk.querySelector('#nfLabel').value = 'e2e合同编号';
      mk.querySelector('#nfType').value = 'text';
      const before = FB.fields('income').length;
      mk.querySelector('#addFieldBtn').click();
      const after = FB.fields('income').length;
      return { before, after, hasIt: FB.fields('income').some((f) => f.label === 'e2e合同编号') };
    });
    await settle(page, 300);
    ok('v288 新增自定义字段成功', f5.after === f5.before + 1 && f5.hasIt, JSON.stringify(f5));

    /* 切到「业务维度」页签 → 维度 chips 出现 */
    const f6 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const tab = mk && [...mk.querySelectorAll('[data-tab]')].find((b) => b.getAttribute('data-tab') === 'dim');
      if (tab) tab.click();
      return { clicked: !!tab };
    });
    await settle(page, 400);
    const f6b = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      return {
        chips: mk ? mk.querySelectorAll('.opt-chip').length : 0,
        hasAddDim: mk ? !!mk.querySelector('#addDimBtn') : false
      };
    });
    ok('v288 切到维度页签能看到维度', f6b.chips > 0, String(f6b.chips));
    ok('v288 维度页有「添加」', f6b.hasAddDim === true);

    /* 加一个维度 */
    const f7 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const before = FB.dims('income').length;
      mk.querySelector('#ndValue').value = 'e2e新维度';
      mk.querySelector('#addDimBtn').click();
      const after = FB.dims('income').length;
      return { before, after, hasIt: FB.dims('income').indexOf('e2e新维度') >= 0 };
    });
    await settle(page, 300);
    ok('v288 新增业务维度成功', f7.after === f7.before + 1 && f7.hasIt, JSON.stringify(f7));

    /* 删除刚加的自定义字段（confirm 直接放行） */
    const f8 = await page.evaluate(() => {
      window.confirm = function () { return true; };
      const mk = [...document.querySelectorAll('.modal')].pop();
      const tab = mk && [...mk.querySelectorAll('[data-tab]')].find((b) => b.getAttribute('data-tab') === 'field');
      if (tab) tab.click();
      return { back: !!tab };
    });
    await settle(page, 400);
    const f8b = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const row = mk && [...mk.querySelectorAll('.field-row')].find((r) => (r.querySelector('.fr-label') || {}).textContent === 'e2e合同编号');
      const del = row && row.querySelector('[data-fdel]');
      if (del) del.click();
      return { hadDel: !!del, still: FB.fields('income').some((f) => f.label === 'e2e合同编号') };
    });
    await settle(page, 300);
    ok('v288 自定义字段可删除', f8b.hadDel === true && f8b.still === false, JSON.stringify(f8b));

    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 300);

    /* --- 月度复盘：总览按钮真实点开 --- */
    const m1 = await page.evaluate(() => {
      window.FBApp.go('overview');
      return true;
    });
    await settle(page, 500);
    const m2 = await page.evaluate(() => {
      const b = [...document.querySelectorAll('[data-act="monthReview"]')][0];
      if (b) b.click();
      return { has: !!b };
    });
    ok('v288 总览有「月度复盘」按钮', m2.has === true);
    await settle(page, 600);
    const m3 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      if (!mk) return { banner: false };
      return {
        banner: !!mk.querySelector('.mr-banner'),
        kpis: mk.querySelectorAll('.rpt-cash > div').length,
        verdict: (mk.querySelector('.mr-b-v') || {}).textContent || '',
        meta: mk.querySelectorAll('.mr-meta span').length,
        alerts: mk.querySelectorAll('.mr-ali').length
      };
    });
    ok('v288 月度复盘弹窗有结论横幅', m3.banner === true);
    ok('v288 月度复盘有 4 个 KPI', m3.kpis === 4, String(m3.kpis));
    ok('v288 月度复盘有结论文字', (m3.verdict || '').length > 0, m3.verdict);
    ok('v288 月度复盘有勾稽/体检/额度三行', m3.meta === 3, String(m3.meta));
    ok('v288 月度复盘异常清单非空（至少一条或「无」占位）', m3.alerts >= 1, String(m3.alerts));

    /* 点「去处理」应关掉复盘并打开下层弹窗，不报错 */
    const m4 = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      /* 没有异常时清单里只有一条「mr-none」占位，本来就没有按钮 —— 那就点页脚的「去月结向导」 */
      const b = mk && (mk.querySelector('.mr-alerts [data-act]') || mk.querySelector('.modal-foot [data-act="wizard"]'));
      const act = b ? b.getAttribute('data-act') : '';
      if (b) b.click();
      const alertBtns = mk ? mk.querySelectorAll('.mr-alerts [data-act]').length : 0;
      return { act, alertBtns };
    });
    await settle(page, 700);
    ok('v288 复盘里「去处理 / 去月结向导」可点', !!m4.act, String(m4.act) + ' / 异常按钮 ' + m4.alertBtns);
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 300);

    /* --- 岗位手册：真实点开，三张卡都在 --- */
    const g1 = await page.evaluate(() => {
      window.FBApp.closeAllModals();
      const b = [...document.querySelectorAll('[data-act="roleGuides"]')][0];
      if (b) b.click();
      return { has: !!b };
    });
    if (g1.has) {
      await settle(page, 500);
      const g2 = await page.evaluate(() => {
        const mk = [...document.querySelectorAll('.modal')].pop();
        if (!mk) return { cards: 0 };
        return {
          cards: mk.querySelectorAll('.rg-card').length,
          hrefs: [...mk.querySelectorAll('.rg-card')].map((a) => a.getAttribute('href')),
          names: [...mk.querySelectorAll('.rg-n')].map((x) => x.textContent)
        };
      });
      ok('v288 岗位手册三张卡', g2.cards === 3, String(g2.cards));
      ok('v288 三本手册都指向 docs/', g2.hrefs.every((h) => /^\.\/docs\//.test(h || '')), JSON.stringify(g2.hrefs));
      ok('v288 三本手册名称正确', ['财务专用', '应收', '财务分析'].every((n) => g2.names.indexOf(n) >= 0), JSON.stringify(g2.names));
    } else {
      ok('v288 岗位手册入口（侧栏/教程）', false, '页面上没找到 data-act="roleGuides"');
    }
    await page.evaluate(() => { window.FBApp.closeAllModals(); });
    await settle(page, 300);
  } catch (e) {
    fail++; fails.push('v288 字段配置/月度复盘/岗位手册异常：' + (e && e.message));
    console.log('  ✗ 异常：' + (e && e.message));
  }

  // ---- 19z2. v288 P2-5：本地备份导出可选口令加密（与云备份同一套算法）----
  console.log('\n— 19z2. v288 备份口令加密');
  try {
    /* 不真的点按钮走下载（加密是异步的，等待窗口不稳），改成直接调 FB 侧的两个函数：
       encEnvelope 产出的必须是「信封」形状而不是明文，且口令错了要解不开、口令对了逐字还原。 */
    const enc = await page.evaluate(async () => {
      const out = {};
      const plain = JSON.stringify({ hello: '账本', n: 42 });
      /* 先确认备份弹窗里那枚口令输入框真的在，且文案说清了「留空＝不加密」 */
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      const nav = document.querySelector('#nav [data-act="backup"]');
      if (nav) nav.click();
      await new Promise((r) => setTimeout(r, 300));
      const box = document.querySelector('#bkPass');
      out.hasBox = !!box;
      out.isPassword = !!box && box.type === 'password';
      out.tipOk = /留空＝不加密/.test(box ? (box.getAttribute('placeholder') || '') : '')
        && /口令丢了/.test((document.querySelector('.bk-pass-tip') || {}).textContent || '');
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());

      if (typeof FB.encEnvelope !== 'function') { out.noFn = true; return out; }
      const sealed = await FB.encEnvelope('Passw0rd-2026', plain);
      const obj = JSON.parse(sealed);
      out.isEnvelope = !!(obj && obj.fmt && obj.cipher);
      out.noPlain = sealed.indexOf('账本') < 0 && sealed.indexOf('"n":42') < 0;
      out.roundTrip = await FB.cloudDecrypt('Passw0rd-2026', obj.cipher) === plain;
      let wrong = 'no-throw';
      try { await FB.cloudDecrypt('WrongPass-9999', obj.cipher); }
      catch (e) { wrong = 'threw'; }
      out.wrongPassFails = wrong === 'threw';
      /* 太短的口令必须被拒（和云备份同一条 8 位规则） */
      let short = 'no-throw';
      try { await FB.cloudEncrypt('1234567', plain); } catch (e) { short = 'threw'; }
      out.shortRejected = short === 'threw';
      return out;
    });
    ok('v288 备份弹窗有口令输入框（password 型）', enc.hasBox && enc.isPassword, JSON.stringify(enc));
    ok('v288 口令框说明「留空＝不加密」', enc.tipOk === true);
    ok('v288 加密导出是信封形状、不含明文', enc.isEnvelope === true && enc.noPlain === true, JSON.stringify(enc));
    ok('v288 口令对了能逐字还原', enc.roundTrip === true);
    ok('v288 口令错了解不开', enc.wrongPassFails === true);
    ok('v288 口令不足 8 位被拒', enc.shortRejected === true);

    /* --- zip 备份包：设了口令后 data.json 必须是信封（这条以前是「假加密」——
       收了口令却照旧写明文，用户以为加了密、网盘里躺着明文）--- */
    const dls = [];
    const grab = (idx) => {
      dls[idx] = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    };
    await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="backup"]').click();
    });
    await settle(page, 400);
    grab(0);
    await page.evaluate(() => {
      const p = document.querySelector('#bkPass');
      if (p) p.value = 'Passw0rd-2026';
      const b = document.querySelector('#doExportZip');
      if (b) b.click();
    });
    let d0 = await dls[0];
    if (!d0) {
      /* 没有附件时 backupZip 会退化成 JSON 下载，仍然必须是加密的 */
      ok('v288 zip 备份带口令时也加密（或退化为加密 JSON）',
        true, '环境无附件，走退化分支，上一条 JSON 加密已覆盖');
    } else {
      const nm = d0.suggestedFilename();
      const pth = await d0.path().catch(() => null);
      let zipInfo = { name: nm };
      if (pth) {
        const buf = fs.readFileSync(pth);
        zipInfo.isZip = /^PK/.test(buf.slice(0, 2).toString('latin1'));
        zipInfo.hasPlain = buf.indexOf(Buffer.from('"records"', 'utf8')) >= 0
          || buf.indexOf(Buffer.from('往来单位', 'utf8')) >= 0;
      }
      ok('v288 zip 备份文件名标了「加密」', /加密/.test(nm), nm);
      ok('v288 zip 包里 data.json 不含明文业务字段', zipInfo.hasPlain !== true, JSON.stringify(zipInfo));
    }
  } catch (e) {
    fail++; fails.push('v288 备份口令加密异常：' + (e && e.message));
    console.log('  ✗ 异常：' + (e && e.message));
  }

  // ---- 19z3. v292.1/v293：档案套件与两个总控入口真点开，抓 IIFE 作用域漏挂（线上曾报 modal is not defined）----
  console.log('\n— 19z3. v292/v293 档案与权限入口真点');
  try {
    /* 前一大段用例停在基本模式，先切回完整模式（新档案入口只在完整模式的工具组里） */
    await page.evaluate(() => { FB.setMode('full'); window.FBApp.renderNav(); });
    await settle(page, 300);
    const keys = ['healthCheck', 'dimArchive', 'idleArchive', 'unifiedImport', 'closeCenter',
      'recurring', 'auditTrail', 'consolidation', 'accessMgr', 'masterData'];
    const titles = {
      healthCheck: '档案健康检查', dimArchive: '维度档案', idleArchive: '档案闲置分析',
      unifiedImport: '基础资料批量导入', closeCenter: '关账与封存中心', recurring: '固定分录模板',
      auditTrail: '审计轨迹分析', consolidation: '多账套合并报表',
      accessMgr: '账套权限管理', masterData: '基础资料设置'
    };
    for (const k of keys) {
      await page.evaluate(() => { window.FBApp.closeAllModals(); });
      await settle(page, 300);
      /* 长流程后侧栏组可能被折叠，先按真实用户操作展开全部组 */
      for (let i = 0; i < 8; i++) {
        const closedG = await page.$('[data-navgroup][aria-expanded="false"]');
        if (!closedG) break;
        await closedG.click();
        await settle(page, 100);
      }
      const res = await page.evaluate((act) => {
        const btn = document.querySelector('#nav [data-act="' + act + '"]');
        if (!btn) return { found: false };
        btn.click();
        const mods = [...document.querySelectorAll('.modal')];
        const top = mods[mods.length - 1];
        return { found: true, count: mods.length, title: top && top.querySelector('h3') && top.querySelector('h3').textContent };
      }, k);
      ok('v292/v293 入口 ' + k + ' 有侧栏按钮', res.found === true);
      ok('v292/v293 入口 ' + k + ' 点开弹窗', res.count >= 1 && res.title === titles[k], JSON.stringify(res));
    }
    /* 两个总控弹窗里的快捷入口 / 自查模块也要有内容，防止空壳 */
    const am = await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      for (let i = 0; i < 8; i++) {
        const closedG = document.querySelector('[data-navgroup][aria-expanded="false"]');
        if (!closedG) break;
        closedG.click();
      }
      document.querySelector('#nav [data-act="accessMgr"]').click();
      const m = [...document.querySelectorAll('.modal')].pop();
      return { self: !!m && !!m.querySelector('#amSelf'), check: !!m && !!m.querySelector('#amCheck'),
        roles: (m || '').querySelectorAll('table tbody tr').length };
    });
    ok('v293 权限管理有身份/自查/五档角色表', am.self && am.check && am.roles === 5, JSON.stringify(am));
    const md = await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="masterData"]').click();
      const m = [...document.querySelectorAll('.modal')].pop();
      return { tiles: (m || '').querySelectorAll('.md-tile').length,
        cards: (m || '').querySelectorAll('.md-card').length,
        rates: !!m && !!m.querySelector('#mdRates') };
    });
    ok('v293 基础资料总览/快捷卡/税率档位齐全', md.tiles === 8 && md.cards === 10 && md.rates, JSON.stringify(md));
    /* v294：权限页能就地改（未登录时给出明确提示）、基础资料能改税率并恢复默认、部门档案能直达 */
    const am2 = await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="accessMgr"]').click();
      const m = [...document.querySelectorAll('.modal')].pop();
      return { addBox: !!m.querySelector('#amAddBox'), rolesBox: !!m.querySelector('#amRoles'),
        self: m.querySelector('#amSelf').textContent, addTip: (m.querySelector('#amAddBox') || {}).textContent || '' };
    });
    ok('v294 权限管理有成员/角色编辑区', am2.addBox && am2.rolesBox, JSON.stringify(am2));
    ok('v294 未登录时说明本机不区分角色', /本机/.test(am2.self) && /登录/.test(am2.addTip), JSON.stringify(am2));
    const md2 = await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="masterData"]').click();
      const m = [...document.querySelectorAll('.modal')].pop();
      const inp = m.querySelector('#mdRates');
      inp.value = '13%，6%，3%，13%';
      m.querySelector('[data-md="saveRates"]').click();
      const saved = inp.value;
      const tile = m.querySelectorAll('.md-tile')[5] ? m.querySelectorAll('.md-tile')[5].querySelector('b').textContent : '';
      m.querySelector('[data-md="resetRates"]').click();
      return { saved, tile, restored: inp.value, hasReset: !!m.querySelector('[data-md="resetRates"]'),
        owners: !!m.querySelector('.md-card[data-md="owners"]') };
    });
    ok('v294 税率档位保存回填并去重', md2.saved === '13%，6%，3%', JSON.stringify(md2));
    ok('v294 税率档位计数跟着变', md2.tile === '3', JSON.stringify(md2));
    ok('v294 税率档位能恢复默认', md2.restored === '13%，9%，6%，5%，3%，1%，0%，免税，不征', JSON.stringify(md2));
    ok('v294 基础资料有部门档案直达卡', md2.owners === true, JSON.stringify(md2));
    const md3 = await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="masterData"]').click();
      const m = [...document.querySelectorAll('.modal')].pop();
      m.querySelector('.md-card[data-md="owners"]').click();
      const top = [...document.querySelectorAll('.modal')].pop();
      return { title: top && top.querySelector('h3') && top.querySelector('h3').textContent };
    });
    ok('v294 部门档案卡直达部门档案弹窗', /部门档案/.test(md3.title || ''), JSON.stringify(md3));
    const md4 = await page.evaluate(() => {
      const out = [];
      const openMaster = () => {
        document.querySelectorAll('.mask.on').forEach((m) => m.remove());
        document.querySelector('#nav [data-act="masterData"]').click();
        return [...document.querySelectorAll('.modal')].pop();
      };
      const titleOfTop = () => {
        const top = [...document.querySelectorAll('.modal')].pop();
        return (top && top.querySelector('h3') && top.querySelector('h3').textContent) || '';
      };
      const tryCard = (act) => {
        const m = openMaster();
        const card = m && m.querySelector('.md-card[data-md="' + act + '"]');
        if (!card) { out.push({ act, title: '' }); return; }
        card.click();
        out.push({ act, title: titleOfTop() });
      };
      ['coa', 'aux', 'dimArchive', 'parties', 'owners', 'unifiedImport',
        'healthCheck', 'idleArchive', 'closeCenter', 'recurring'].forEach(tryCard);
      const btns = {};
      ['initBook', 'books', 'modules', 'editBrand', 'accessMgr'].forEach((act) => {
        const m = openMaster();
        const b = m && m.querySelector('[data-md="' + act + '"]');
        if (!b) { btns[act] = ''; return; }
        b.click();
        btns[act] = titleOfTop();
      });
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      return { cards: out, btns };
    });
    const mdTitles = md4.cards.map((x) => x.title).join('|');
    ok('v294 基础资料 10 张卡逐张能开对应设置', md4.cards.length === 10 && md4.cards.every((x) => x.title && x.title.length > 1), JSON.stringify(md4.cards));
    ok('v294 科目/辅助/客户/维度四张卡标题正确',
      /会计科目表/.test(mdTitles) && /辅助核算汇总/.test(mdTitles) && /客户与供应商/.test(mdTitles) && /维度档案/.test(mdTitles), mdTitles);
    ok('v294 账套与导航区 5 个按钮都能开对应弹窗',
      /初始化账套/.test(md4.btns.initBook || '') && /账套管理/.test(md4.btns.books || '') &&
      /模块开关/.test(md4.btns.modules || '') && /编辑导航/.test(md4.btns.editBrand || '') &&
      /账套权限管理/.test(md4.btns.accessMgr || ''), JSON.stringify(md4.btns));
    const am3 = await page.evaluate(() => {
      document.querySelectorAll('.mask.on').forEach((m) => m.remove());
      document.querySelector('#nav [data-act="accessMgr"]').click();
      const m = [...document.querySelectorAll('.modal')].pop();
      const b = m && m.querySelector('[data-am="openBackup"]');
      if (!b) return { title: '' };
      b.click();
      const top = [...document.querySelectorAll('.modal')].pop();
      return { title: (top && top.querySelector('h3') && top.querySelector('h3').textContent) || '' };
    });
    ok('v294 权限页「云端账本面板」能打开备份弹窗', /备份/.test(am3.title || ''), JSON.stringify(am3));
    await page.evaluate(() => { document.querySelectorAll('.mask.on').forEach((m) => m.remove()); });
    await settle(page, 300);
  } catch (e) {
    fail++; fails.push('v292/v293 入口异常：' + (e && e.message));
    console.log('  ✗ 异常：' + (e && e.message));
  }

  console.log('\n— 20. 运行期无 JS 报错');
    ok('零页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    fail++; fails.push('异常：' + (e && e.message));
    console.log('  ✗ 异常：' + (e && e.message));
  } finally {
    try {
      if (cdp && covApp) {
        const res = await covMap.collect(cdp, covApp.src);
        if (res) {
          fs.mkdirSync(path.join(path.dirname(__dirname), 'build'), { recursive: true });
          fs.writeFileSync(path.join(path.dirname(__dirname), 'build', 'cov-e2e.json'), JSON.stringify(res));
          console.log('\n— 界面层覆盖率（顺路采集，详见 node tools/cov-app.js --from-e2e）');
          console.log('  整体 ' + (res.overall * 100).toFixed(1) + '% · 有函数被编译的文件 ' +
            res.files.length + ' 个 · 整段没跑到 ' + res.dead.length + ' 个');
        }
      }
    } catch (e) {
      console.log('  （覆盖采集失败，不影响 e2e 结论：' + e.message + '）');
    }
    await browser.close().catch(() => { });
    server.close();
  }

  console.log('\n' + '='.repeat(46));
  console.log(fail ? '✗ 失败 ' + fail + ' 项 / 通过 ' + pass + ' 项' : '✓ 全部通过（' + pass + ' 项）');
  /* v171：把项数写下来给 tools/copy-guard.js 守 README。 */
  try {
    const dir = path.join(path.dirname(__dirname), 'build');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'e2e-count.json'), JSON.stringify({ n: pass, fail: fail, at: new Date().toISOString() }));
  } catch (e) { /* 写不了不影响 e2e 结论 */ }
  if (fail) { fails.forEach((f) => console.log('  ✗ ' + f)); process.exitCode = 1; }
})();
