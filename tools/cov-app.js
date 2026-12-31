#!/usr/bin/env node
/* 财务工作台 · 界面层（src/app）覆盖率（v99 起；v100.3 改为以 e2e 为主源）
 *
 * 为什么要量：`src/app/` 两万行、15 个模块，数据层有 3000 条单测，界面层以前只有断言、没有覆盖数。
 *
 * 两种取数方式：
 *   · `node tools/cov-app.js`            自己造一条「导览」路线（15 模块 + 按钮挨个点），约 1 分钟，本地随手看
 *   · `node tools/cov-app.js --from-e2e` 读 `build/cov-e2e.json`（`tools/e2e.js` 跑完 1000 多项真流程后写的），CI 用这个
 *
 * 为什么 e2e 那份更可信（v100.2 的教训）：导览只点「按钮」，弹窗点完就关，
 * 所以互抵 / 月结向导 / 备份 / 批量导入这 10 个文件会显示「0 个函数被编译」——
 * 那不是没测，是**导览根本没打开那几个弹窗**。真流程跑一遍，这些文件才会亮。
 *
 * 必须说清的限制：V8 精确覆盖只报告**被编译过**的函数。
 *   · 文件里有函数、命中 0 → 分母是「编译过但没跑」，覆盖率偏高；
 *   · 整个文件 0 个函数 → 这段一次都没被碰到，最硬的信号，单独列出来。
 * 所以百分比适合横向比文件、看趋势，不适合当 KPI 绝对值。
 *
 * 闸门（v100.3 起按实测定的）：整体 ≥ 30%；函数数 ≥ 10 的文件单查 ≥ 5%。
 *   v171 起：6 个高风险文件另设专项下限（FILE_FLOORS，棘轮：只上调不下调）。
 *   5% 不是「合格线」，是「不许整段黑」的底线 —— 实测各文件 5.9%~93.3%，分散度很大，
 *   一刀切 20% 会逼着为凑数去点没意义的按钮；这里只求「没有整段黑的文件」。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, '财务系统.html');
const DUMP = path.join(ROOT, 'build', 'cov-e2e.json');

const MIN_COVER = 0.30;        // 整体函数覆盖率下限
const PER_FILE_MIN = 0.05;     // 单文件下限（只查函数数 ≥ PER_FILE_MIN_FN 的文件）
const PER_FILE_MIN_FN = 10;     // 低于这个函数数的文件不查（4 个函数的小文件翻倍波动太大）
/* v171：高风险文件单独设下限（棘轮：只往上调，不往下改）。
   这几个是「线上 bug 常出 / 弹窗深、入口多」的地方，5% 的底线对它们太松。
   数取实测往下取整，先守住现状，再往上提。 */
const FILE_FLOORS = {
  'app/24-月结向导.js': 0.70,
  'app/25-应收应付对账表.js': 0.40,
  'app/12-收付款批量导入.js': 0.40,
  'app/20-备份与恢复.js': 0.55,
  'app/08-流水认领单据.js': 0.20,
  'app/15-月结与期初余额.js': 0.25,
  /* v288：原来这两段是 0% —— 一行都没跑到，等于没人守。
     补了 19z1 那节 e2e 后实测 71.4% / 80.0%，下限按实测往里取整，先把它们钉住。 */
  'app/14-字段配置.js': 0.70,
  'app/29c-月度复盘与岗位手册.js': 0.75
};

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const FROM_E2E = argv.includes('--from-e2e');
const TOPN = (function () {
  const i = argv.indexOf('--top');
  return i >= 0 ? (+argv[i + 1] || 10) : 0;
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAP = require('./cov-map');

function loadPlaywright() {
  const tries = ['playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core'];
  for (const t of tries) { try { return require(t); } catch (e) { } }
  return null;
}

const pad = (s, n) => {
  s = String(s);
  const w = n - [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return s + ' '.repeat(Math.max(0, w));
};

function report(res, source) {
  const { overall, totalFn, totalHit, files, dead } = res;
  const lowFiles = files.filter((r) => r.fn >= PER_FILE_MIN_FN && r.cover < PER_FILE_MIN);
  const floorHits = files.filter((r) => FILE_FLOORS[r.file] != null && r.cover < FILE_FLOORS[r.file]);
  const gateOk = overall >= MIN_COVER && lowFiles.length === 0 && floorHits.length === 0;

  if (JSON_OUT) {
    console.log(JSON.stringify({ source, overall, totalFn, totalHit, files, dead,
      gate: { ok: gateOk, minCover: MIN_COVER, perFileMin: PER_FILE_MIN, lowFiles: lowFiles.map((r) => r.file),
        floorHits: floorHits.map((r) => r.file + ' ' + (r.cover * 100).toFixed(1) + '% < ' + (FILE_FLOORS[r.file] * 100) + '%') } }, null, 2));
    return { ok: gateOk };
  }

  console.log('\n界面层（src/app）函数覆盖率 —— 数据源：' + source + '\n');
  console.log(pad('文件', 42) + pad('函数', 6) + pad('执行', 6) + pad('覆盖', 8) + '行覆盖');
  console.log('-'.repeat(74));
  files.forEach((r) => {
    const flag = (r.fn >= PER_FILE_MIN_FN && r.cover < PER_FILE_MIN) ? '  ← 低于单文件下限'
      : (FILE_FLOORS[r.file] != null && r.cover < FILE_FLOORS[r.file]) ? '  ← 低于专项下限 ' + (FILE_FLOORS[r.file] * 100) + '%' : '';
    console.log(pad(r.file, 42) + pad(r.fn, 6) + pad(r.hit, 6) +
      pad((r.cover * 100).toFixed(1) + '%', 8) + (r.lineCover * 100).toFixed(1) + '%' + flag);
  });
  console.log('-'.repeat(74));
  console.log(pad('合计', 42) + pad(totalFn, 6) + pad(totalHit, 6) + (overall * 100).toFixed(1) + '%');

  if (TOPN) {
    console.log('\n最该补测的 ' + TOPN + ' 个文件（按未覆盖函数数）：');
    files.slice().sort((a, b) => (b.fn - b.hit) - (a.fn - a.hit)).slice(0, TOPN).forEach((r) => {
      console.log('  · ' + r.file + '  未覆盖 ' + (r.fn - r.hit) + '/' + r.fn + '，如第 ' + (r.missLines.join('、') || '?') + ' 行');
    });
  }

  if (dead.length) {
    console.log('\n整段没跑到（0 个函数被编译，这段一次都没执行）：');
    dead.forEach((f) => console.log('  · ' + f));
  }

  console.log('\n闸门：整体 ≥ ' + MIN_COVER * 100 + '%、单文件（≥' + PER_FILE_MIN_FN + ' 个函数）≥ ' + PER_FILE_MIN * 100 + '%、高风险文件专项下限 → ' +
    (gateOk ? '✓ 通过' : '✗ 未通过'));
  if (!gateOk) {
    if (overall < MIN_COVER) console.log('  · 整体 ' + (overall * 100).toFixed(1) + '% 低于下限');
    lowFiles.forEach((r) => console.log('  · ' + r.file + ' 仅 ' + (r.cover * 100).toFixed(1) + '%（' + r.hit + '/' + r.fn + '）'));
    floorHits.forEach((r) => console.log('  · ' + r.file + ' 仅 ' + (r.cover * 100).toFixed(1) + '%（专项下限 ' + (FILE_FLOORS[r.file] * 100) + '%）'));
  }
  return { ok: gateOk };
}

(async () => {
  const app = MAP.loadApp();
  if (!app) { console.log('✗ 找不到 src/app/'); process.exit(1); }

  /* ① 读 e2e 的成品数据 */
  if (FROM_E2E) {
    if (!fs.existsSync(DUMP)) {
      console.log('✗ 没有 ' + path.relative(ROOT, DUMP) + '（先跑 node tools/e2e.js）');
      process.exit(1);
    }
    const res = JSON.parse(fs.readFileSync(DUMP, 'utf8'));
    const { ok } = report(res, 'e2e 全流程（' + (res.acts ? res.acts + ' 个动作' : '真流程') + '）');
    process.exitCode = ok ? 0 : 1;
    return;
  }

  /* ② 自己跑导览 */
  if (!fs.existsSync(HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  const pw = loadPlaywright();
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
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })).newPage();
  const cdp = await page.context().newCDPSession(page);

  let res = null;
  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('#nav .nav-item');
    await sleep(300);
    await MAP.start(cdp);

    const mods = await page.evaluate(() => FB.navList().map((m) => m.k));
    for (const k of mods) {
      await page.evaluate((m) => FBApp.go(m), k);
      await sleep(180);
    }
    const tools = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('[data-act]').forEach((e) => {
        const a = e.getAttribute('data-act');
        if (a && !/^nav-|^month-|^page-/.test(a) && out.indexOf(a) < 0) out.push(a);
      });
      return out;
    });
    for (const k of mods) {
      await page.evaluate((m) => FBApp.go(m), k);
      await sleep(120);
      await page.evaluate(() => {
        const acts = [];
        document.querySelectorAll('#content [data-act]').forEach((e) => {
          const a = e.getAttribute('data-act');
          if (a && acts.indexOf(a) < 0) acts.push(a);
        });
        acts.slice(0, 40).forEach((a) => {
          const el = document.querySelector('[data-act="' + a + '"]');
          if (el) { try { el.click(); } catch (e) { } }
        });
      });
      await sleep(160);
      await page.keyboard.press('Escape');
      await sleep(80);
    }

    /* v118：侧栏工具（互抵 / 批量导入 / 月结向导 / 日志 / 备份 / 老板 PPT …）不在 #content 里，
       上面那轮按钮点击根本没碰到它们 —— 这些文件才一直是「0 个函数被编译」。
       这里按侧栏顺序一个个点开，看完就 Esc 关掉，只求「打开过」。 */
    const navActs = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('#nav [data-act]').forEach((e) => {
        const a = e.getAttribute('data-act');
        if (a && a !== 'backup' && out.indexOf(a) < 0) out.push(a);
      });
      return out;
    });
    /* 弹窗里的按钮也得点：智能认款 / 互抵 / 客户账期这些挂在「对账」「应付」弹窗内部，
       只开弹窗不点里面，那些文件的函数照样一个都不会编译。备份类跳过（会触发下载）。 */
    const SKIP_INNER = { backup: 1, backupZip: 1, books: 1, initBook: 1, shareholder: 1 };
    for (const a of navActs) {
      await page.evaluate((act) => {
        const el = document.querySelector('#nav [data-act="' + act + '"]');
        if (el) { try { el.click(); } catch (e) { } }
      }, a);
      await sleep(220);
      if (!SKIP_INNER[a]) {
        const inner = await page.evaluate(() => {
          const out = [];
          document.querySelectorAll('.mask [data-act], [role="dialog"] [data-act]').forEach((e) => {
            const x = e.getAttribute('data-act');
            if (x && out.indexOf(x) < 0) out.push(x);
          });
          return out.slice(0, 8);
        });
        for (const k of inner) {
          await page.evaluate((act) => {
            const el = document.querySelector('.mask [data-act="' + act + '"], [role="dialog"] [data-act="' + act + '"]');
            if (el) { try { el.click(); } catch (e) { } }
          }, k);
          await sleep(160);
          await page.keyboard.press('Escape');
          await sleep(90);
        }
      }
      await page.keyboard.press('Escape');
      await sleep(120);
    }

    res = await MAP.collect(cdp, app.src);
    if (!res) { console.log('✗ 没在页面里找到 src/app 那段脚本（构建方式变了？）'); process.exit(1); }
    res.acts = mods.length + tools.length;
  } finally {
    await browser.close();
    server.close();
  }

  const { ok } = report(res, '导览 ' + res.acts + ' 个动作');
  process.exitCode = ok ? 0 : 1;
})();
