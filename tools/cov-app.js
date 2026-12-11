#!/usr/bin/env node
/* 财务工作台 · 界面层（src/app）覆盖率（v99 P1-1）
 *
 * 为什么要有它：`src/app/` 1.5 万行、15 个模块，一直是「测了但不知道测到哪」——
 * 数据层有 3000 条单测，界面层只有 e2e 的断言，覆盖率从来没量过（等于 0 进度）。
 * 这里用 Chrome 自带的精确覆盖（Profiler.startPreciseCoverage），跑一遍「导览」：
 * 15 个模块挨个进、16 个工具挨个开、每个模块点一遍能点的按钮，
 * 然后把 V8 给的**函数级**命中数按字节偏移映射回 src/app/*.js 的每一个文件。
 *
 * 为什么能映射：`tools/src-join.js` 是按文件名顺序**纯拼接**（没有加分隔符），
 * 所以拼接体的字符偏移可以直接按各文件 `text.length` 累加切分；V8 的偏移正好
 * 也是 UTF-16 码元，两者一致，不需要 sourcemap。
 *
 * 用法：
 *   node tools/cov-app.js              跑一遍，打印每文件覆盖率 + 闸门判定
 *   node tools/cov-app.js --json       机器可读（给 CI / 脚本用）
 *   node tools/cov-app.js --top 15     额外列出「最该补测的文件」
 * 一个必须说清楚的限制：V8 的精确覆盖**只报告被编译过的函数** ——
 * 从没被任何代码路径引用到的函数压根不会出现，所以「没跑到」有两种形态：
 *   · 文件里有函数、命中 0 个 → 这里的分母算的是「编译过但没跑」，覆盖率会被抬高；
 *   · 整个文件 0 个函数 → 说明这段**一次都没被碰到**，这反而是最硬的信号，
 *     单独列在「整段没跑到」里，别和百分比混着看。
 * 结论：这个百分比用来横向比文件、看趋势，不适合当绝对值 KPI。
 * 闸门：整体 ≥ MIN_COVER（贴着 v99 实测值留余量），低于它说明导览退化或按钮大失灵。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, '财务系统.html');
const MIN_COVER = 0.30;              // 整体函数覆盖率下限（v99 实测见下）
const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const TOPN = (function () {
  const i = argv.indexOf('--top');
  return i >= 0 ? (+argv[i + 1] || 10) : 0;
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadPlaywright() {
  const tries = ['playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core'];
  for (const t of tries) { try { return require(t); } catch (e) { } }
  return null;
}

/* 把整段源码按 parts 切回文件：返回 [{file, start, end}] （end 不含） */
function ranges(parts) {
  let at = 0;
  return parts.map((p) => {
    const start = at;
    at += p.text.length;
    return { file: p.file, start, end: at };
  });
}

function fileOf(rs, off) {
  for (const r of rs) if (off >= r.start && off < r.end) return r.file;
  return '(外部)';
}

(async () => {
  if (!fs.existsSync(HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  const pw = loadPlaywright();
  if (!pw) { console.log('✗ 没装 playwright（npm i playwright）'); process.exit(1); }

  const join = require('./src-join');
  const appParts = join.parts('app');
  if (!appParts) { console.log('✗ 找不到 src/app/'); process.exit(1); }
  const appSrc = appParts.map((p) => p.text).join('');
  const RS = ranges(appParts);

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

  try {
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('#nav .nav-item');
    await sleep(300);
    await cdp.send('Debugger.enable');      // getScriptSource 需要它，否则拿不到脚本正文
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });

    /* 导览：跟真人用一遍的顺序差不多 —— 先 15 个模块，再 16 个工具 */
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
        /* 每个模块把「看得见的按钮」都点一遍，弹窗点完就关 —— 覆盖的是按钮背后的分支 */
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

    const { result } = await cdp.send('Profiler.takePreciseCoverage');
    await cdp.send('Profiler.stopPreciseCoverage');

    /* 找到装着 app 代码的那段脚本。
       注意：构建是把 core 与 app 拼进**同一个** <script>（之间还有别的片段），
       所以不是「源码相等」而要找「包含」并记下 app 在脚本里的起点 base，
       后面的字节偏移都要减掉它才能映射回 src/app 的文件。 */
    const head = appSrc.slice(0, 120), tail = appSrc.slice(-120);
    let target = null, base = 0;
    for (const sc of result) {
      let src = '';
      try { src = (await cdp.send('Debugger.getScriptSource', { scriptId: sc.scriptId })).scriptSource; } catch (e) { continue; }
      const at = src.indexOf(head);
      if (at < 0) continue;
      if (src.indexOf(tail, at) < 0) continue;
      target = sc; base = at; break;
    }
    if (!target) { console.log('✗ 没在页面里找到 src/app 那段脚本（构建方式变了？）'); process.exit(1); }

    if (process.env.COV_DEBUG) {
      const offs = target.functions.map((f) => (f.ranges[0] ? f.ranges[0].startOffset : 0));
      console.log('DEBUG base=' + base + ' appLen=' + appSrc.length + ' fns=' + target.functions.length +
        ' minOff=' + Math.min(...offs) + ' maxOff=' + Math.max(...offs) +
        ' scripts=' + result.length + ' targetSrcLen=' + (await cdp.send('Debugger.getScriptSource', { scriptId: target.scriptId })).scriptSource.length);
    }
    const stat = new Map();
    RS.forEach((r) => stat.set(r.file, { fn: 0, hit: 0, lines: new Set(), linesHit: new Set() }));
    const lineOf = (off0) => { const off = Math.max(0, off0); let n = 1; for (let i = 0; i < off && i < appSrc.length; i++) if (appSrc.charCodeAt(i) === 10) n++; return n; };
    let totalFn = 0, totalHit = 0;
    for (const fn of target.functions) {
      const start = (fn.ranges && fn.ranges[0] ? fn.ranges[0].startOffset : 0) - base;
      const f = fileOf(RS, start);
      const st = stat.get(f);
      if (!st) continue;
      totalFn++; st.fn++;
      const hit = fn.ranges.some((r) => r.count > 0);
      if (hit) { totalHit++; st.hit++; }
      st.lines.add(lineOf(start));
      if (hit) st.linesHit.add(lineOf(start));
    }

    const rowsAll = [...stat.entries()].map(([file, v]) => ({
      file, fn: v.fn, hit: v.hit,
      cover: v.fn ? v.hit / v.fn : 0,
      lineCover: v.lines.size ? v.linesHit.size / v.lines.size : 0,
      missLines: [...v.lines].filter((l) => !v.linesHit.has(l)).slice(0, 8)
    })).sort((a, b) => a.cover - b.cover);
    const dead = rowsAll.filter((r) => r.fn === 0);
    const rows = rowsAll.filter((r) => r.fn > 0);

    const overall = totalFn ? totalHit / totalFn : 0;

    if (JSON_OUT) {
      console.log(JSON.stringify({ overall, totalFn, totalHit, files: rows, dead: dead.map((d) => d.file) }, null, 2));
    } else {
      console.log('\n界面层（src/app）函数覆盖率 —— 导览：' + mods.length + ' 个模块 × 各自按钮 + ' + tools.length + ' 个工具动作\n');
      const pad = (s, n) => { s = String(s); const w = n - [...s].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0); return s + ' '.repeat(Math.max(0, w)); };
      console.log(pad('文件', 40) + pad('函数', 6) + pad('执行', 6) + pad('覆盖', 8) + '行覆盖');
      console.log('-'.repeat(72));
      rows.forEach((r) => {
        console.log(pad(r.file, 40) + pad(r.fn, 6) + pad(r.hit, 6) +
          pad((r.cover * 100).toFixed(1) + '%', 8) + (r.lineCover * 100).toFixed(1) + '%');
      });
      console.log('-'.repeat(72));
      console.log(pad('合计', 40) + pad(totalFn, 6) + pad(totalHit, 6) +
        pad((overall * 100).toFixed(1) + '%', 8));
      if (dead.length) {
        console.log('\n整段没跑到（0 个函数被编译，说明这段一行都没执行）：');
        dead.forEach((d) => console.log('  · ' + d.file));
      }
      if (TOPN) {
        console.log('\n最该补测的 ' + TOPN + ' 个文件（函数覆盖最低）：');
        rows.slice(0, TOPN).forEach((r) => {
          console.log('  ' + r.file + '  ' + (r.cover * 100).toFixed(1) + '%（' + (r.fn - r.hit) + '/' + r.fn + ' 个函数没跑到）行 ' + r.missLines.join(','));
        });
      }
    }

    const gateOK = overall >= MIN_COVER;
    if (!JSON_OUT) {
      console.log('\n闸门：整体 ≥ ' + (MIN_COVER * 100).toFixed(0) + '% → ' +
        (gateOK ? '✓ 通过（' + (overall * 100).toFixed(1) + '%）' : '✗ 不通过（' + (overall * 100).toFixed(1) + '%）'));
    }
    process.exitCode = gateOK ? 0 : 1;
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => { console.log('✗ ' + ((e && e.stack) || e)); process.exit(1); });
