#!/usr/bin/env node
/* 财务工作台 · 布局快照（谁把界面挤歪了，这里会红）
 *
 * 用法：
 *   node tools/layout-snapshot.js              与基线比
 *   node tools/layout-snapshot.js --update     把当前布局写成基线
 *   node tools/layout-snapshot.js --show       只打印当前布局，不判
 *
 * 量什么：几个「挤歪了用户一眼就看见」的区域 —— 侧栏、顶栏、KPI 卡片网格、
 * 主表格、底部按钮条。每个区域记四件事：
 *   1. 在不在（display 不是 none 且宽高 > 0）
 *   2. 位置和大小（四舍五入到 8px 的格子，避免亚像素抖动误报）
 *   3. 有没有横向溢出（内容比容器宽 —— 表格列多了最常见的毛病）
 *   4. 跟视口的相对位置（左/中/右三档，避免不同机器像素密度差异）
 *
 * 为什么不比截图：字体渲染在不同机器上差几个像素，截图比对必然天天红。
 * 结构化的「位置分档 + 溢出标记」稳定得多，也够抓住真问题。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, '财务系统.html');
const BASELINE = path.join(__dirname, 'layout-baseline.json');
const args = process.argv.slice(2);

/* 这些选择器是「骨架」，不是「内容」。内容（多少行、什么数字）天天变，骨架不该变。 */
const TARGETS = [
  ['侧栏', '.sidebar'],
  ['侧栏-品牌', '.sidebar .brand'],
  ['侧栏-模块列表', '.sidebar nav'],
  ['顶栏', '.topbar'],
  ['顶栏-标题', '.topbar h1'],
  ['主内容区', '.main'],
  ['KPI 卡片网格', '.kpis'],
  ['第一张 KPI 卡', '.kpis .kpi'],
  ['主表格容器', '.table-scroll'],
  ['主表格', '.table-scroll table'],
  ['底部按钮条', '.toolbar'],
  ['页面根', 'body']
];

/* 文字撑开的宽度跟字体走：同一句话在本机和 CI 的标题框能差 24px（实测 392 vs 416）。
   这类节点的宽度不比，只比高度 —— 高度变了才说明真的换行了。 */
const SKIP_W = new Set(['顶栏-标题']);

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
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const launchOpts = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const exe = process.env.PW_CHROMIUM ||
    (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome')
      ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) launchOpts.executablePath = exe;

  const browser = await pw.chromium.launch(launchOpts);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'load' });
  await page.waitForTimeout(1200);

  /* 两个视图：总览（没有明细表）和收入模块（有表格、有筛选条）。
     只量一个视图会漏掉「表格列多了把页面撑歪」这个最常见的毛病。 */
  const snapOf = () => page.evaluate(function (targets) {
    const vw = window.innerWidth;
    const bucket = (n) => Math.round(n / 8) * 8;
    const zoneOf = (r) => {
      const c = r.left + r.width / 2;
      if (c < vw / 3) return '左';
      if (c < vw * 2 / 3) return '中';
      return '右';
    };
    const out = {};
    targets.forEach(function (t) {
      const el = document.querySelector(t[1]);
      if (!el) { out[t[0]] = { present: false }; return; }
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      out[t[0]] = {
        present: true,
        visible: visible,
        x: bucket(r.left), y: bucket(r.top),
        w: bucket(r.width), h: bucket(r.height),
        zone: zoneOf(r),
        overflowX: el.scrollWidth > el.clientWidth + 4
      };
    });
    out['__viewport'] = { w: window.innerWidth, h: window.innerHeight };
    out['__page'] = { overflowX: document.documentElement.scrollWidth > window.innerWidth + 4 };
    return out;
  }, TARGETS);

  const snap = await snapOf();
  await page.evaluate(function () {
    const btn = document.querySelector('.nav-item[data-mod="income"]');
    if (btn) btn.click();
  });
  await page.waitForTimeout(900);
  const snapTable = await snapOf();

  await browser.close();
  server.close();

  if (errors.length) {
    console.log('✗ 页面报错（布局快照不采信带错的页面）：');
    errors.forEach((e) => console.log('  · ' + e));
    process.exit(1);
  }

  const show = function (label, snap) {
    console.log(label + '（视口 ' + snap.__viewport.w + '×' + snap.__viewport.h + '）');
    TARGETS.map((t) => t[0]).filter((n) => snap[n] && snap[n].present).forEach(function (n) {
      const s = snap[n];
      console.log('  ' + n.padEnd(16, ' ') + (s.visible ? '可见' : '隐藏') +
        '  x' + String(s.x).padStart(6) + ' y' + String(s.y).padStart(5) +
        '  ' + String(s.w).padStart(5) + '×' + String(s.h).padStart(4) +
        '  ' + s.zone + (s.overflowX ? '  ⚠ 横向溢出' : ''));
    });
    console.log('  整页横向溢出：' + (snap.__page.overflowX ? '有 ⚠' : '无'));
  };
  show('布局快照·总览', snap);
  show('布局快照·收入模块', snapTable);

  if (args.includes('--show')) return;

  if (args.includes('--update')) {
    fs.writeFileSync(BASELINE, JSON.stringify({ at: new Date().toISOString(), snap: snap, snapTable: snapTable }, null, 2) + '\n');
    console.log('\n  基线已更新 → ' + path.relative(ROOT, BASELINE));
    return;
  }

  let base = null;
  try { base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')); } catch (e) { }
  if (!base) { console.log('\n  没有基线（先跑一次 --update）'); return; }

  const TOL = 16;   // 位置/尺寸允许差 16px（两格）
  const bad = [];
  const diff = function (view, b, c) {
    Object.keys(b).forEach(function (n) {
      if (n.indexOf('__') === 0) return;
      const bb = b[n], cc = c[n];
      const p = view + '·' + n;
      if (!cc || cc.present !== bb.present) { bad.push(p + '：' + (bb.present ? '不见了' : '冒出来了')); return; }
      if (!bb.present) return;
      if (bb.visible !== cc.visible) bad.push(p + '：可见性变了（' + (bb.visible ? '可见→隐藏' : '隐藏→可见') + '）');
      if (Math.abs(bb.x - cc.x) > TOL || Math.abs(bb.y - cc.y) > TOL) {
        bad.push(p + '：位置从 (' + bb.x + ',' + bb.y + ') 移到 (' + cc.x + ',' + cc.y + ')');
      }
      if ((!SKIP_W.has(n) && Math.abs(bb.w - cc.w) > TOL) || Math.abs(bb.h - cc.h) > TOL) {
        bad.push(p + '：尺寸从 ' + bb.w + '×' + bb.h + ' 变成 ' + cc.w + '×' + cc.h);
      }
      if (bb.zone !== cc.zone) bad.push(p + '：从「' + bb.zone + '」挪到「' + cc.zone + '」');
      if (bb.overflowX !== cc.overflowX) bad.push(p + '：横向溢出 ' + (cc.overflowX ? '新出现' : '消失了'));
    });
    if (b.__page.overflowX !== c.__page.overflowX) {
      bad.push(view + '：整页横向溢出 ' + (c.__page.overflowX ? '新出现' : '消失了'));
    }
  };
  diff('总览', base.snap, snap);
  if (base.snapTable) diff('收入模块', base.snapTable, snapTable);

  if (bad.length) {
    console.log('\n✗ 布局变了：');
    bad.forEach((x) => console.log('  · ' + x));
    console.log('  是故意改的版式才跑 --update。');
    process.exit(1);
  }
  console.log('\n  ✓ 布局与基线一致');
})().catch((e) => { console.log('✗ ' + (e && e.stack || e)); process.exit(1); });
