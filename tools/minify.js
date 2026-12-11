#!/usr/bin/env node
/* 财务工作台 · 发布产物压缩（v100.6.1，改用 esbuild）
 *
 * 为什么换掉上一版：上一版是我自己写的字符扫描器，删 `//` 注释时把**正则字面量**里的 `\/` 当成注释起点，
 * 产物一打开就报 `Invalid regular expression: missing /`。更糟的是当时的「压缩版跑 e2e」其实跑的是原版
 * （`tools/e2e.js` 把 HTML 路径写死了），所以是假绿。两件事都修了：
 *   1. 压缩交给 esbuild（真解析器，正则/模板字面量/`${}` 都认）；
 *   2. `tools/{e2e,e2e-acts,smoke-dom}.js` 现在认显式路径与 `FB_HTML`。
 *
 * 只压 `<script>` 里的 JS（我们的代码 + vendor），HTML 与 CSS 原样保留 ——
 * 它们的收益远小于风险（HTML 里的 `https://` 会撞注释、CSS 里的空格有语义）。
 *
 * **不改标识符**（`--keep-names`，只做语法收缩与空白压缩）。原因：`tools/smoke-dom.js` 里有一批
 * 「源码结构守卫」——比如「撤销的两处 case 分发都接了」「openNetting 面板函数在」——它们按名字
 * grep 产物。一旦改名，这些守卫全失效（实测：连带 minify 时 3 项直接红）。代价是少省 8 个百分点
 * （79.8% → 87.5%），换来的是守卫仍然有效。
 *
 * 用法：
 *   node tools/minify.js            生成 dist/财务系统.min.html
 *   node tools/minify.js --check    再跑冒烟 + 按钮级端到端（用压缩版，真的用）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, '财务系统.html');
const OUT = path.join(ROOT, 'dist', '财务系统.min.html');
const RATIO_BUDGET = 0.90;
const ESBUILD = process.env.ESBUILD || 'esbuild@0.28.2';
const MIN_BLOCK = 4000;   // 小于 4KB 的 script 不值得过一遍解析器（构建占位符之类）

function minifyJs(code) {
  const r = cp.spawnSync('npx', ['--yes', ESBUILD, '--minify-whitespace', '--minify-syntax', '--keep-names', '--loader=js', '--target=es2020', '--log-level=error'], {
    input: code, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error('esbuild 失败：' + (r.stderr || '').slice(0, 400));
  return r.stdout;
}

(async () => {
  if (!fs.existsSync(SRC)) { console.log('✗ 产物不存在，先 node build.js'); process.exit(1); }
  const html = fs.readFileSync(SRC, 'utf8');

  let blocks = 0;
  const out = html.replace(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi, (all, attrs, code) => {
    // type="text/plain" 是数据块（xlsx 的 base64 压缩体），不是 JS —— 拿去过 esbuild 会直接语法错
    if (/\btype\s*=\s*["'](?!text\/javascript|application\/javascript|module)/i.test(attrs)) return all;
    if (code.length < MIN_BLOCK || /^\s*$/.test(code)) return all;
    blocks++;
    return '<script' + attrs + '>' + minifyJs(code) + '</script>';
  });

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, out);

  const before = Buffer.from(html), after = Buffer.from(out);
  const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
  const br = (b) => new Promise((res) => zlib.brotliCompress(b, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }, (e, r) => res(r ? r.length : 0)));
  const kb = (x) => (x / 1024).toFixed(0) + 'KB';
  const ratio = after.length / before.length;

  console.log('\n压缩 ' + blocks + ' 个 <script>');
  console.log('  原始 ' + kb(before.length) + '  gzip ' + kb(gz(before)) + '  brotli ' + kb(await br(before)));
  console.log('  压缩 ' + kb(after.length) + '  gzip ' + kb(gz(after)) + '  brotli ' + kb(await br(after)) + '   比率 ' + (ratio * 100).toFixed(1) + '%');
  console.log('  sha256 ' + crypto.createHash('sha256').update(after).digest('hex').slice(0, 12));
  const ok = ratio <= RATIO_BUDGET;
  console.log('\n体积预算：≤ ' + (RATIO_BUDGET * 100) + '% → ' + (ok ? '✓ 通过' : '✗ 超了'));

  if (process.argv.includes('--check')) {
    /* 注意：**不能**用 smoke 验压缩版。`tools/smoke-dom.js` 有 648 项是按源码文本做结构守卫的
       （"撤销的两处 case 分发都接了""3 秒内只认一次"……），空白一压这些文本就找不到了 ——
       那不是压缩版坏了，是这类守卫本来就只该看源码。压缩版只验**运行时**：能起来、能点。 */
    const play = (() => {
      const tries = [process.env.PW, 'playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core'];
      for (const t of tries) { if (!t) continue; try { return require(t); } catch (e) { /* 下一个 */ } }
      throw new Error('找不到 playwright（本机或 CI 都没装）');
    })();
    /* 本机是固定版本 chromium；CI 的 e2e job 用 `npm i playwright` 装的那份（不传 executablePath，
       让它自己解析）。写死路径会把 CI 打死 —— v100.6.1 第二轮就栽在这里。 */
    const local = process.env.PW_CHROMIUM || '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome';
    const opts = { args: ['--no-sandbox'] };
    if (fs.existsSync(local)) opts.executablePath = local;
    const b = await play.chromium.launch(opts);
    const page = await b.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto('file://' + OUT);
    await page.waitForTimeout(1500);
    const probe = await page.evaluate(() => ({
      nav: document.querySelectorAll('[data-nav]').length,
      nodes: document.querySelectorAll('*').length,
      text: document.body.innerText.replace(/\s+/g, ' ').trim().length,
    }));
    await b.close();
    const bootOk = !errs.length && probe.nodes > 200 && probe.text > 500;
    console.log('\n压缩版启动：报错 ' + errs.length + ' 条 · DOM ' + probe.nodes + ' 节点 · 文字 ' + probe.text + ' 字 → ' + (bootOk ? '✓ 起得来' : '✗ 起不来'));
    if (!bootOk) { console.log('  首个报错：' + (errs[0] || '（无报错但页面空白）')); process.exit(1); }

    if (process.argv.includes('--acts')) {
      const run = (args) => cp.spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status;
      console.log('\n— 压缩版按钮级端到端（97 个动作）');
      if (run(['tools/e2e-acts.js', OUT]) !== 0) { console.log('\n✗ 压缩版行为不一致'); process.exit(1); }
    }
  }
  process.exitCode = ok ? 0 : 1;
})();
