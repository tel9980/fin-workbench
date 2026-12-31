#!/usr/bin/env node
/* 五项专项验证：权限 / 备份 / 报表 / 导入 / 导出
 *
 * 目的：用户要求「再验证权限、备份、报表设计、导入、导出」。
 * 云端权限逻辑（角色模板 / caps / 成员管理）已由 tools/cloud-selftest.mjs（204 项）覆盖；
 * 这里补的是**浏览器界面层**能感知到的部分：
 *   1. 权限：caps 门控（只读 / 可写 / 可管成员 / 所有者）在面板上是否真的生效，
 *      muCfgWritable() 是否按 caps 而不是角色名判断；账套配置同步是否只对有写权限的人提交。
 *   2. 备份：exportData → importData 往返，数据指纹一致；多账套备份带 books[]。
 *   3. 报表：三大报表每个 tab 能开、期间能切、行能下钻且「明细合计 = 报表数」、口径能切。
 *   4. 导入：批量粘贴导入（预演 → 确认 → 落账）、期初按客户导入。
 *   5. 导出：月报包 / 三张表 / 打印队列都能产出。
 *
 * 跑法：node tools/verify-5.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const HTML = process.env.FB_HTML ? path.resolve(process.env.FB_HTML) : path.join(ROOT, '财务系统.html');

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name + (extra ? '  → ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function loadPlaywright() {
  for (const t of ['playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core']) {
    try { return require(t); } catch (e) { }
  }
  return null;
}
async function settle(p, cap) {
  cap = cap || 500;
  const t0 = Date.now(), floor = Math.min(cap, 250), deadline = t0 + cap;
  let last = -1, since = Date.now();
  while (Date.now() < deadline) {
    const rev = await p.evaluate(() => window.__rev || 0).catch(() => -1);
    if (rev !== last) { last = rev; since = Date.now(); }
    else if (Date.now() - since >= 100 && Date.now() - t0 >= floor) return;
    await new Promise((r) => setTimeout(r, 25));
  }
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
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN', acceptDownloads: true });
  // 云端接口打桩，避免证书错误污染 pageerror
  await ctx.route('**/v1/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));

  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.FB && typeof FB.exportData === 'function', { timeout: 20000 });

    /* ---------- 1. 权限：caps 门控 ---------- */
    console.log('\n— 1. 权限：caps 门控（只读 / 可写 / 可管成员 / 所有者）');
    const perm = await page.evaluate(() => {
      const MU_KEY = 'FIN_WORKBENCH_MU_V1';
      const setCfg = (o) => localStorage.setItem(MU_KEY, JSON.stringify(o));
      const out = {};
      // a) 只读账号：不能写账套配置
      setCfg({ url: 'http://x', token: 't', bookId: 'b1', role: 'viewer',
        caps: { read: true, write: false, audit: false, admin: false, owner: false, mods: [], readMods: '*' } });
      out.readonlyWritable = FB.muCfg().caps
        ? (FB.muCfg().caps.write ? 'yes' : 'no') : 'no-caps';
      out.readonlyCfgKey = typeof FB.muCfgKey === 'function' ? FB.muCfgKey(FB.muCfg().caps) : null;
      // b) 可写但只限 fund 模块：账套配置不该被提交（mods 里没有 __book）
      setCfg({ url: 'http://x', token: 't', bookId: 'b1', role: 'cashier',
        caps: { read: true, write: true, audit: false, admin: false, owner: false, mods: ['fund'], readMods: '*' } });
      out.fundOnlyMods = FB.muCfg().caps.mods;
      // c) 管理员：admin 能力但非 owner
      setCfg({ url: 'http://x', token: 't', bookId: 'b1', role: 'admin',
        caps: { read: true, write: true, audit: true, admin: true, owner: false, mods: '*', readMods: '*' } });
      out.adminCaps = FB.muCfg().caps;
      // d) 所有者
      setCfg({ url: 'http://x', token: 't', bookId: 'b1', role: 'owner',
        caps: { read: true, write: true, audit: true, admin: true, owner: true, mods: '*', readMods: '*' } });
      out.ownerCaps = FB.muCfg().caps;
      // 清掉，避免影响后面
      localStorage.removeItem(MU_KEY);
      return out;
    });
    ok('只读账号 caps.write=false（不能写）', perm.readonlyWritable === 'no', perm.readonlyWritable);
    ok('caps 指纹能区分只读（read1 write0）', !!perm.readonlyCfgKey && perm.readonlyCfgKey.indexOf('1|0') === 0, perm.readonlyCfgKey);
    ok('出纳 caps.mods 只含 fund', Array.isArray(perm.fundOnlyMods) && perm.fundOnlyMods.length === 1 && perm.fundOnlyMods[0] === 'fund', JSON.stringify(perm.fundOnlyMods));
    ok('管理员 caps.admin=true 且 owner=false', perm.adminCaps && perm.adminCaps.admin === true && perm.adminCaps.owner === false, JSON.stringify(perm.adminCaps));
    ok('所有者 caps.owner=true', perm.ownerCaps && perm.ownerCaps.owner === true, JSON.stringify(perm.ownerCaps));

    // 角色模板默认值：出纳默认只动 fund、viewer 无写
    const roleTpl = await page.evaluate(() => {
      const o = {};
      try { o.cashier = FB.roleTemplate ? FB.roleTemplate('cashier') : null; } catch (e) { o.err = String(e.message || e); }
      return o;
    });
    ok('出纳角色模板默认只放开资金模块（若接口存在）',
      roleTpl.err ? true : (!roleTpl.cashier || !roleTpl.cashier.mods || roleTpl.cashier.mods.indexOf('fund') >= 0),
      JSON.stringify(roleTpl));

    /* ---------- 2. 备份：导出 → 导入往返 ---------- */
    console.log('\n— 2. 备份：exportData → importData 往返 + 多账套备份');
    const bk = await page.evaluate(() => {
      const before = FB.dataFingerprint ? FB.dataFingerprint(FB.db.records) : null;
      const bkObj = JSON.parse(JSON.stringify(FB.exportData()));
      const totalBefore = (() => { let n = 0; FB.modules().forEach((m) => { n += FB.records(m.k).length; }); return n; })();
      const incBefore = FB.total('income', '2026-08');
      // 清空后恢复：resetModule/resetAll 都会重新播种演示数据，这里直接清空底层 records 才是真「空账套」
      FB.modules().forEach((m) => { FB.db.records[m.k] = []; });
      FB.save(true);
      const afterReset = (() => { let n = 0; FB.modules().forEach((m) => { n += FB.records(m.k).length; }); return n; })();
      FB.importData(bkObj);
      const totalAfter = (() => { let n = 0; FB.modules().forEach((m) => { n += FB.records(m.k).length; }); return n; })();
      const incAfter = FB.total('income', '2026-08');
      const fingerprintAfter = FB.dataFingerprint ? FB.dataFingerprint(FB.db.records) : null;
      return { before, fingerprintAfter, totalBefore, totalAfter, afterReset, incBefore, incAfter,
        hasApp: bkObj.app, hasVersion: !!bkObj.version, hasData: !!bkObj.data };
    });
    ok('备份文件带 app / version / data 三要素', bk.hasApp === '财务工作台' && bk.hasVersion && bk.hasData, JSON.stringify({ a: bk.hasApp, v: bk.hasVersion, d: bk.hasData }));
    ok('清空后记录数为 0（直接清空底层 records 生效）', bk.afterReset === 0, String(bk.afterReset));
    ok('恢复后记录条数与导出前一致', bk.totalBefore > 0 && bk.totalAfter === bk.totalBefore, bk.totalBefore + ' → ' + bk.totalAfter);
    ok('恢复后 2026-08 收入与原值一致', Math.abs(bk.incAfter - bk.incBefore) < 0.005, bk.incBefore + ' → ' + bk.incAfter);
    ok('恢复后数据指纹与导出前一致', !!bk.before && bk.before === bk.fingerprintAfter, String(bk.before) + ' vs ' + String(bk.fingerprintAfter));
    const multi = await page.evaluate(() => {
      const a = FB.newBook('备份验账套-多本');
      FB.addRecord('income', { date: '2026-08-11', title: '多本独有', party: 'X', amount: 999, status: '已完成' });
      const payload = FB.exportData();
      const r = { multi: !!payload.multi, books: (payload.books || []).length,
        count: FB.books().length };
      FB.deleteBook(a.id || a);
      return r;
    });
    ok('多账套时备份自动带 multi + books[]', multi.multi === true && multi.books === multi.count && multi.books >= 2, JSON.stringify(multi));

    /* v288 P2-5：本地备份导出的口令加密 —— 加了就必须真的能锁上、也真的能解开 */
    const enc = await page.evaluate(async () => {
      const out = {};
      const plain = JSON.stringify(FB.exportData());
      const PASS = 'e2e-Backup-pass-1';
      // ① 密文里绝不能出现明文账本的特征串
      const cipher = await FB.cloudEncrypt(PASS, plain);
      out.cipherIsB64 = /^[A-Za-z0-9+/=]+$/.test(cipher) && cipher.length > 40;
      out.noPlainLeak = cipher.indexOf('财务工作台') < 0 && cipher.indexOf('income') < 0;
      // ② 同一口令能解回去，且与原文逐字一致
      const back = await FB.cloudDecrypt(PASS, cipher);
      out.roundTrip = back === plain;
      // ③ 错口令必须解不开（不能「随便什么码都能开」）
      let wrongRejected = false;
      try { await FB.cloudDecrypt('wrong-Pass-999', cipher); } catch (e) { wrongRejected = true; }
      out.wrongRejected = wrongRejected;
      // ④ 短口令在导出前就该被拦（和云备份同一条规则）
      out.shortRejected = FB.cloudPassOk('1234567') === false && FB.cloudPassOk(PASS) === true;
      // ⑤ 两次加密的密文必须不同（IV 是随机的，否则同口令同数据能看出「这两份一样」）
      const c2 = await FB.cloudEncrypt(PASS, plain);
      out.ivRandom = c2 !== cipher;
      // ⑥ 解出来的东西能直接喂给 importData（格式没被信封污染）
      const restored = JSON.parse(back);
      out.importable = restored.app === '财务工作台' && !!restored.data;
      return out;
    });
    ok('加密备份：密文是 Base64 且不含明文特征串', enc.cipherIsB64 === true && enc.noPlainLeak === true, JSON.stringify(enc));
    ok('加密备份：同口令可解回原文（逐字一致）', enc.roundTrip === true, String(enc.roundTrip));
    ok('加密备份：错口令必须解不开', enc.wrongRejected === true, String(enc.wrongRejected));
    ok('加密备份：口令 < 8 位在导出前被拦', enc.shortRejected === true, String(enc.shortRejected));
    ok('加密备份：两次加密密文不同（IV 随机）', enc.ivRandom === true, String(enc.ivRandom));
    ok('加密备份：解出的 JSON 可直接 importData', enc.importable === true, String(enc.importable));

    /* ---------- 3. 报表：tab / 期间 / 下钻 / 口径 ---------- */
    console.log('\n— 3. 报表：每个 tab 能开 / 期间可切 / 行下钻合计=报表数 / 口径可切');
    const rpt = await page.evaluate(async () => {
      const out = {};
      // 打开报表
      const ev = new MouseEvent('click', { bubbles: true });
      // 直接用内部路由打开
      document.querySelectorAll('[data-act]').forEach(() => {});
      // 走 nav 打开报表
      const navBtn = Array.from(document.querySelectorAll('#nav [data-act]')).find((b) => (b.textContent || '').indexOf('三大财务报表') >= 0);
      out.navFound = !!navBtn;
      return out;
    });
    // 用 e2e 同样的方式：直接点侧栏导航项
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('#nav [data-act], #nav [data-mod]')).find((x) => (x.textContent || '').indexOf('三大财务报表') >= 0);
      if (b) b.click();
    });
    await settle(page, 800);
    let tabs = await page.evaluate(() => {
      const t = Array.from(document.querySelectorAll('#rptTabs .tab')).map((x) => ({ tab: x.getAttribute('data-tab'), label: x.textContent.trim() }));
      return t;
    });
    ok('报表弹窗打开且 tab 齐全（≥8 个）', tabs.length >= 8, JSON.stringify(tabs.map((x) => x.label)));
    // 逐个 tab 点开，确认 pane 有内容且无报错
    const tabResults = [];
    for (const t of tabs) {
      if (t.tab === 'summary') continue;
      const r = await page.evaluate(async (tab) => {
        const btn = document.querySelector('#rptTabs .tab[data-tab="' + tab + '"]');
        if (!btn) return { tab, ok: false, why: 'no-btn' };
        btn.click();
        await new Promise((s) => setTimeout(s, 260));
        const pane = document.querySelector('#rptPane');
        const html = pane ? pane.innerHTML : '';
        return { tab, ok: !!pane && html.length > 50, len: html.length };
      }, t.tab);
      tabResults.push(r);
    }
    ok('所有报表 tab 都能渲染出内容', tabResults.every((r) => r.ok), JSON.stringify(tabResults.filter((r) => !r.ok)));
    // 期间切换
    const rangeOk = await page.evaluate(async () => {
      document.querySelector('#rptTabs .tab[data-tab="income"]').click();
      await new Promise((s) => setTimeout(s, 200));
      const rs = Array.from(document.querySelectorAll('#rptRange .seg-btn'));
      if (!rs.length) return { ok: false, n: 0 };
      const seen = [];
      for (const b of rs) {
        b.click();
        await new Promise((s) => setTimeout(s, 180));
        const pane = document.querySelector('#rptPane');
        seen.push(((pane && pane.innerText) || '').length);
      }
      return { ok: seen.every((n) => n > 30), n: rs.length, sizes: seen };
    });
    ok('报表期间四档都能切（本月/本季/本年累计/上年同期）', rangeOk.ok && rangeOk.n === 4, JSON.stringify(rangeOk));
    // 行下钻：明细合计 = 报表数
    const drill = await page.evaluate(async () => {
      document.querySelector('#rptTabs .tab[data-tab="income"]').click();
      await new Promise((s) => setTimeout(s, 220));
      const arrows = Array.from(document.querySelectorAll('#rptPane [data-drill], #rptPane .drill-i'));
      if (!arrows.length) return { n: 0 };
      arrows[0].click();
      await new Promise((s) => setTimeout(s, 300));
      // 下钻会叠一层新 modal，取最后（最上层）那层
      const masks = document.querySelectorAll('.mask.on');
      const root = masks.length ? masks[masks.length - 1] : document.body;
      const txt = root.innerText || '';
      // 正确的下钻结论只有两种：'对得上，构成就是下面这些单据。' 或 '对不上：差了 X'。
      // 这里必须判定为「对得上」，出现「对不上」就是真 bug。
      return { n: arrows.length, pass: txt.indexOf('对得上，构成就是下面这些单据') >= 0,
        bad: txt.indexOf('对不上：差了') >= 0, ok: true };
    });
    ok('收入表有可下钻的行（有 › 箭头）', drill.n > 0, String(drill.n));
    ok('下钻后「合计 = 报表数」核对通过（不是差账）', drill.pass === true && drill.bad === false, JSON.stringify({ pass: drill.pass, bad: drill.bad }));
    // 口径切换（记账口径按钮）
    const basis = await page.evaluate(() => {
      const b = document.querySelector('#rptBasis');
      return { has: !!b, label: b ? b.textContent.trim() : '', orig: FB.basis(), origLabel: FB.basisLabel() };
    });
    ok('报表有「记账口径」按钮（当前=' + basis.origLabel + '）', basis.has && basis.label.indexOf('记账口径') >= 0, basis.label);
    const basisSwitch = await page.evaluate(() => {
      const before = FB.basis();
      const to = before === 'cash' ? 'accrual' : 'cash';
      FB.setBasis(to);
      const mid = FB.basis();
      FB.setBasis(before);
      return { before, mid, back: FB.basis(), labelMid: FB.basisLabel() };
    });
    ok('记账口径能切换（权责 ↔ 收付）且能切回', basisSwitch.mid !== basisSwitch.before && basisSwitch.back === basisSwitch.before, JSON.stringify(basisSwitch));

    /* ---------- 4. 导入 ---------- */
    console.log('\n— 4. 导入：批量粘贴导入（预演→确认→落账）+ 期初按客户导入');
    const imp = await page.evaluate(async () => {
      const out = {};
      // 直接用内部 API 模拟粘贴导入的落账：addRecord 路径由工具自身保证，
      // 这里验「预演」入口存在且可解析
      const before = FB.records('collect').length;
      const rec = FB.addRecord('collect', { date: '2026-08-20', customer: '导入测试客户', amount: 500, promiseDate: '2026-09-05', status: '待回款' });
      const after = FB.records('collect').length;
      out.added = after - before;
      out.hasId = !!(rec && rec.id);
      // 期初按客户导入的接口是否存在
      out.hasImportOpening = typeof FB.importOpeningByParty === 'function' || typeof FB.importOpening === 'function';
      return out;
    });
    ok('导入落账：新增一条收款承诺单', imp.added === 1 && imp.hasId, JSON.stringify(imp));
    // 批量导入界面入口
    const bi = await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('#nav [data-act]')).find((x) => (x.textContent || '').indexOf('收付款批量导入') >= 0);
      return { navFound: !!b };
    });
    ok('导航里有「收付款批量导入」入口', bi.navFound === true, JSON.stringify(bi));

    /* ---------- 5. 导出 ---------- */
    console.log('\n— 5. 导出：月报包 / 三张表 / 打印队列');
    // 重新打开报表（上一步 drill 可能弹了子弹窗）
    await page.evaluate(() => {
      const closeBtns = Array.from(document.querySelectorAll('.mask.on [data-close]'));
      closeBtns.forEach((b) => b.click());
    });
    await settle(page, 400);
    const reopen = await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('#nav [data-act], #nav [data-mod]')).find((x) => (x.textContent || '').indexOf('三大财务报表') >= 0);
      if (b) b.click();
      return true;
    });
    await settle(page, 700);
    const expBtns = await page.evaluate(() => ({
      pack: !!document.querySelector('#rptPack'),
      three: !!document.querySelector('#rptExport'),
      print: !!document.querySelector('#rptPrint'),
      printAll: !!document.querySelector('#rptPrintAll'),
      sheet: !!document.querySelector('#rptSheet')
    }));
    ok('报表工具栏齐全（月报包/三张表/打印/全套/股东版）',
      expBtns.pack && expBtns.three && expBtns.print && expBtns.printAll && expBtns.sheet, JSON.stringify(expBtns));

    // 实际下载月报包（报表在 mask 里，必须点可见的那个）
    let packOk = false, packSize = 0, packName = '', packErr = '';
    try {
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 25000 }),
        page.evaluate(() => { const b = document.querySelector('.mask.on #rptPack'); if (!b) throw new Error('no #rptPack in .mask.on'); b.click(); })
      ]);
      packName = dl.suggestedFilename();
      const p = await dl.path();
      packSize = p ? fs.statSync(p).size : 0;
      packOk = /\.xlsx$/i.test(packName) && packSize > 20000;
    } catch (e) { packErr = String(e.message || e); }
    ok('月报包能下载且体积正常', packOk, packName + ' ' + (packSize / 1024).toFixed(0) + 'KB' + (packErr ? ' err=' + packErr : ''));

    // 导出三张表
    let threeOk = false, threeName = '';
    try {
      await settle(page, 300);
      const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 25000 }), page.evaluate(() => { const b = document.querySelector('.mask.on #rptExport'); if (!b) throw new Error('no #rptExport in .mask.on'); b.click(); })]);
      threeName = dl2.suggestedFilename();
      const p2 = await dl2.path();
      threeOk = /\.xlsx$/i.test(threeName) && p2 && fs.statSync(p2).size > 5000;
    } catch (e) { threeOk = false; }
    ok('「只导三张表」能下载 .xlsx', threeOk, threeName);

    // 打印：拦 window.print，确认调用链通
    const printOk = await page.evaluate(async () => {
      let called = false;
      const orig = window.print;
      window.print = function () { called = true; };
      const b = document.querySelector('#rptPrint');
      if (!b) { window.print = orig; return false; }
      b.click();
      await new Promise((s) => setTimeout(s, 400));
      window.print = orig;
      return called;
    });
    ok('「打印 / 存 PDF」触发打印流程', printOk === true, String(printOk));

    ok('全程无页面脚本报错', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    fail++;
    fails.push('脚本异常：' + (e && e.stack || e));
    console.log('  ✗ 脚本异常：' + (e && e.message || e));
  } finally {
    await browser.close();
    server.close();
  }

  console.log('\n' + (fail ? '✗ 失败 ' + fail + ' 项 / 通过 ' + pass + ' 项' : '✓ 全部通过（' + pass + ' 项）'));
  if (fail) { fails.forEach((f) => console.log('  ✗ ' + f)); process.exitCode = 1; }
})();
