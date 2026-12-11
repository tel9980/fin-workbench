#!/usr/bin/env node
/* 财务工作台 · 切模块体感闸门（v100.4 P0-1）
 *
 * 为什么要有它：`tools/perf-gate.js` 只防「相对基线退化 3 倍」，没有绝对上限，
 * 所以「切一下要 90ms」这种事它永远是绿的。这一条量两个东西：
 *   · **热态**：连着切来切去时，一次到底花多少（这是用户天天遇到的）
 *   · **冷态**：某个模块**这辈子第一次**打开要多少（Chart.js 首次初始化在这儿）
 *
 * 怎么量：`src/app/01-外壳.js` 的 `renderUnsafe()` 里埋了分段计时（`window.__goT`，
 * 只有 `window.__GO_TIMING` 为真时才记，平时零成本）：
 *   toolbar 工具栏 / html 拼 HTML / mount 塞进 DOM / bind 挂事件
 * 这里取 html+mount+bind 三项当「切模块成本」；图表绘制发生在下一帧，
 * 单独用「含绘制的端到端」量一列做参考（里面含两帧 ≈33ms 的基线，别当成成本）。
 *
 * 上一轮的教训（写在这儿免得以后又走回去）：v100.2 我用手写探针量出「应收 93ms、应付 87ms」，
 * 那是假象 —— 每轮 await 一个 setTimeout 宏任务，加上首次 Chart.js 初始化，全算进去了。
 * 热态实测是 1~10ms。所以这一版把「首次」和「热态」分开列，谁也别糊在一起看。
 *
 * 用法：node tools/perf-switch.js   通过退出码 0/1
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, '财务系统.html');

/* 预算（绝对毫秒）——按热态实测定的，留 2~4 倍余量：
   热态 p95 实测 3~5ms，取 25ms；冷态首开实测 2~7ms（图表绘制在下一帧，不在这个数里），取 60ms。
   超了先看是不是又有人往 render 里塞同步 IO/大循环，而不是先调预算。 */
const BUDGET_WARM_P95 = 25;
const BUDGET_COLD_FIRST = 60;    // 冷态只比热态多出「首次建表/首次算」的那点，实测 2~7ms
/* 含绘制的端到端（切过去 → 两帧之后）：实测热态 33~66ms，其中约 33ms 是两帧基线本身。
   这条只防「有人往图表里塞了几千个点」这种粗粒度退化，不当作体感指标。 */
const BUDGET_PAINT_P95 = 150;

function loadPlaywright() {
  const tries = ['playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core'];
  for (const t of tries) { try { return require(t); } catch (e) { } }
  return null;
}

(async () => {
  if (!fs.existsSync(HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  const pw = loadPlaywright();
  if (!pw) { console.log('✗ 没装 playwright（npm i playwright）'); process.exit(1); }

  const opts = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const exe = process.env.PW_CHROMIUM ||
    (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome')
      ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) opts.executablePath = exe;

  const browser = await pw.chromium.launch(opts);
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })).newPage();

  try {
    await page.goto('file://' + HTML, { waitUntil: 'load' });
    await page.waitForSelector('#nav .nav-item');
    await page.evaluate(() => { window.__GO_TIMING = true; });

    const mods = await page.evaluate(() => FB.navList().map((m) => m.k));

    /* 零、含绘制的端到端（先量，因为这一项会把 Chart.js 叫起来） */
    const paintAll = [];
    for (let round = 0; round < 3; round++) {
      for (const k of mods) {
        const ms = await page.evaluate(async (m) => {
          const s = performance.now();
          FBApp.go(m);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return performance.now() - s;
        }, k);
        paintAll.push(ms);
      }
    }

    /* 一、冷态：每个模块第一次打开（先清 __goT，读它自己记的那一段） */
    const cold = {};
    for (const k of mods) {
      const seg = await page.evaluate(async (m) => {
        window.__goT = {};
        FBApp.go(m);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const t = (window.__goT || {})[m] || {};
        return t;
      }, k);
      cold[k] = +((seg.html || 0) + (seg.mount || 0) + (seg.bind || 0)).toFixed(1);
      await page.waitForTimeout(30);
    }

    /* 二、热态：来回切 5 轮，取每次的同类三项 */
    const warm = {};
    mods.forEach((k) => { warm[k] = []; });
    for (let round = 0; round < 5; round++) {
      for (const k of mods) {
        const seg = await page.evaluate((m) => {
          window.__goT = {};
          FBApp.go(m);
          const t = (window.__goT || {})[m] || {};
          return t;
        }, k);
        warm[k].push((seg.html || 0) + (seg.mount || 0) + (seg.bind || 0));
      }
    }

    const med = (xs) => { const a = xs.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
    const rows = mods.map((k) => ({
      mod: k,
      cold: cold[k],
      med: +med(warm[k]).toFixed(1),
      max: +Math.max(...warm[k]).toFixed(1)
    }));

    const warmAll = mods.flatMap((k) => warm[k]);
    const sorted = warmAll.slice().sort((a, b) => a - b);
    const p95 = +sorted[Math.floor(sorted.length * 0.95)].toFixed(1);
    const coldFirst = Math.max(...mods.map((k) => cold[k]));

    const pad = (s, n) => String(s).padStart(n);
    console.log('\n切模块成本（html + mount + bind，不含图表绘制与两帧基线）\n');
    console.log('模块' + ' '.repeat(12) + pad('冷态首开', 10) + pad('热态中位', 10) + pad('热态最大', 10));
    console.log('-'.repeat(44));
    rows.forEach((r) => console.log(r.mod.padEnd(14) + pad(r.cold, 10) + pad(r.med, 10) + pad(r.max, 10)));
    console.log('-'.repeat(44));
    const ps = paintAll.slice().sort((a, b) => a - b);
    const paintP95 = +ps[Math.floor(ps.length * 0.95)].toFixed(1);
    console.log('整体：热态 p95 ' + p95 + 'ms（预算 ≤ ' + BUDGET_WARM_P95 + 'ms）· 冷态最慢 ' + coldFirst +
      'ms（预算 ≤ ' + BUDGET_COLD_FIRST + 'ms）· 含绘制 p95 ' + paintP95 + 'ms（预算 ≤ ' + BUDGET_PAINT_P95 + 'ms，含约 33ms 两帧基线）');

    const bad = [];
    if (p95 > BUDGET_WARM_P95) bad.push('热态 p95 ' + p95 + 'ms 超预算 ' + BUDGET_WARM_P95 + 'ms');
    if (coldFirst > BUDGET_COLD_FIRST) bad.push('冷态首开 ' + coldFirst + 'ms 超预算 ' + BUDGET_COLD_FIRST + 'ms');
    if (paintP95 > BUDGET_PAINT_P95) bad.push('含绘制 p95 ' + paintP95 + 'ms 超预算 ' + BUDGET_PAINT_P95 + 'ms');

    if (bad.length) {
      console.log('\n✗ 切模块体感退化了：');
      bad.forEach((b) => console.log('  · ' + b));
      process.exitCode = 1;
    } else {
      console.log('\n✓ 切模块体感达标');
    }
  } finally {
    await browser.close().catch(() => { });
  }
})();
