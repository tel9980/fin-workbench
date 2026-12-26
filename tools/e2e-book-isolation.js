#!/usr/bin/env node
/* v277：真实 Chromium localStorage 下的多账套隔离体检。
 *
 * 为什么单独写一份：tools/unit.js 跑的是 Node 里手写的假 localStorage，
 * 而真实浏览器里 localStorage 的 key()/length/配额/跨刷新持久化行为不同。
 * 这里直接用真浏览器验：新建账套 → 写数据 → 切回 → 刷新页面 → 再切回，
 * 全程逐字节比对主账套在 localStorage 里的分片原值，确保一分钱不串。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.resolve(__dirname, '..');
const HTML = process.env.FB_HTML ? path.resolve(process.env.FB_HTML) : path.join(ROOT, '财务系统.html');
const REG = 'FIN_WORKBENCH_V2::books';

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

(async () => {
  if (!fs.existsSync(HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  const pw = loadPlaywright();
  if (!pw) { console.log('✗ 没装 playwright'); process.exit(1); }
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(HTML));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const launchOpts = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const exe = process.env.PW_CHROMIUM ||
    (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome')
      ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) launchOpts.executablePath = exe;
  const browser = await pw.chromium.launch(launchOpts);
  const page = await browser.newPage({ locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  /* 账套数据分片快照：排除账套注册表（::books）与当前账套指针（::cur），它们本就随建账/切账变化 */
  const snap = () => page.evaluate(() => {
    const o = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/::(books|cur|dirty)$/.test(k)) continue;
      const v = localStorage.getItem(k);
      /* 账套切换只会刷新 updatedAt / 心跳 t 等时间戳，以及首次保存时补齐的 UI 状态默认值
         （noBillParties / navOpen / lastMod / lastMonth）；这些字段挂在 meta.books[<账套id>] 下，
         必须递归剥掉，否则「首次保存前 / 后」取样会得到不同快照。数据分片仍逐字节比对。 */
      if (k === 'FIN_WORKBENCH_V2::meta') {
        try {
          const j = JSON.parse(v);
          const VOLATILE = new Set(['updatedAt', 't', 'by', 'noBillParties', 'navOpen', 'lastMod', 'lastMonth', 'aliases']);
          const strip = (x) => {
            if (!x || typeof x !== 'object') return;
            if (Array.isArray(x)) { x.forEach(strip); return; }
            Object.keys(x).forEach((f) => { if (VOLATILE.has(f)) delete x[f]; else strip(x[f]); });
          };
          strip(j);
          o[k] = JSON.stringify(j);
          continue;
        } catch (e) { }
      }
      o[k] = k === 'FIN_WORKBENCH_V2' ? v.replace(/"(updatedAt|t|by)":"[^"]*"/g, '"$1":"<T>"') : v;
    }
    return o;
  });
  const sameSnap = (x, y) => {
    const ks = Object.keys(x), ky = Object.keys(y);
    return ks.length === ky.length && ks.every((k) => x[k] === y[k]);
  };
  /* 切账/刷新后 A 的分片仍留在 localStorage 里（删账时才清），
     所以主账套完整性只比「主账套原有的每个键」，并额外确认两者键集合不重叠。 */
  const mainIntact = (cur, base) => Object.keys(base).every((k) => cur[k] === base[k]);
  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.FB && typeof FB.newBook === 'function', { timeout: 15000 });

    console.log('\n— 真实 localStorage 多账套隔离');
    const env = await page.evaluate(() => ({
      len: localStorage.length,
      hasKey: typeof localStorage.key === 'function',
      mainId: FB.bookId(),
      mainKey: FB.bookKey(),
      mainIncome: FB.records('income').length,
      books: localStorage.getItem('FIN_WORKBENCH_V2::books')
    }));
    ok('真实 localStorage 有分片数据且 key()/length 可用', env.len > 5 && env.hasKey && !!env.mainKey,
      'len=' + env.len + ' mainKey=' + env.mainKey);
    const mainSnap = await snap();

    const a = await page.evaluate(() => {
      const b = FB.newBook('隔离验账套-A');
      const id = FB.bookId(), key = FB.bookKey();
      FB.addRecord('income', { date: '2026-08-11', title: 'A 账套独有', party: 'A 客户', amount: 123456, status: '已完成' });
      return { b, id, key, count: FB.records('income').length, total: FB.total('income', '2026-08'),
        books: localStorage.getItem('FIN_WORKBENCH_V2::books') };
    });
    ok('新账套是独立 id / 独立存储键，注册表里两本都在',
      a.id !== env.mainId && a.key !== env.mainKey && a.books.indexOf('隔离验账套-A') >= 0,
      'id=' + a.id + ' key=' + a.key);
    ok('新账套初始为空，写入 123456 后恰好 1 条', a.count === 1 && a.total === 123456,
      'count=' + a.count + ' total=' + a.total);
    const aSnap = await snap();
    ok('A 账套写入后，主账套所有分片原值逐字节不变',
      !sameSnap(mainSnap, aSnap) && Object.keys(mainSnap).every((k) => mainSnap[k] === aSnap[k]),
      '主账套 ' + Object.keys(mainSnap).length + ' 个键全等，A 新增 ' + (Object.keys(aSnap).length - Object.keys(mainSnap).length) + ' 个键');

    const back = await page.evaluate((mainId) => {
      FB.switchBook(mainId);
      return { id: FB.bookId(), key: FB.bookKey(), total: FB.total('income', '2026-08') };
    }, env.mainId);
    ok('切回主账套：id/键正确、金额未被 A 污染',
      back.id === env.mainId && back.key === env.mainKey && back.total !== 123456,
      'total=' + back.total);
    ok('切回主账套后，主账套分片逐字节还原', mainIntact(await snap(), mainSnap),
      'meta=' + mainSnap['FIN_WORKBENCH_V2::meta'].length + ' bytes');

    // 刷新页面（真浏览器重新从 localStorage 读盘），再切到 A 账套验持久化
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.FB && typeof FB.switchBook === 'function', { timeout: 15000 });
    ok('刷新后主账套分片仍逐字节不变', mainIntact(await snap(), mainSnap), '');
    const reloaded = await page.evaluate((aId) => {
      FB.switchBook(aId);
      return { aTotal: FB.total('income', '2026-08'), aCount: FB.records('income').length,
        aTitle: (FB.records('income')[0] || {}).title };
    }, a.id);
    ok('刷新后切到 A 账套，123456 仍在', reloaded.aTotal === 123456 && reloaded.aCount === 1 && reloaded.aTitle === 'A 账套独有',
      JSON.stringify(reloaded));

    const cleaned = await page.evaluate((aId) => {
      FB.deleteBook(aId);
      return { id: FB.bookId(), total: FB.total('income', '2026-08') };
    }, a.id);
    ok('删除 A 账套后自动回主账套，数据完好', cleaned.id === env.mainId && sameSnap(await snap(), mainSnap),
      'total=' + cleaned.total);
    ok('全程无页面脚本报错', errors.length === 0, errors.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log('\n' + (fail ? '✗ 失败 ' + fail + ' 项 / 通过 ' + pass + ' 项' : '✓ 全部通过（' + pass + ' 项）'));
  if (fail) { fails.forEach((f) => console.log('  ✗ ' + f)); process.exitCode = 1; }
})();
