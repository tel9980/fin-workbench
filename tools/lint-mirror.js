#!/usr/bin/env node
/* 镜像字段赋值体检（v192）
 *
 * 背景：openAmt / claims / applied / settled / actualIn / actualOut / collected 这些是
 * 「由链接派生」的镜像字段。按设计只有派生函数（refreshOpenAmts / refreshClaims /
 * refreshAppliedMirrors / refreshActualMirrors / allocateCollected）该写它们；别处再手写
 * 一份「算出来」的镜像，就会跟派生结果漂移 —— 这一轮的四个 bug 都是这么来的。
 *
 * 存量还有 78 处老代码（业务分支里自己算），短期改不完。所以用「只减不增」的棘轮：
 *   把当前每文件的赋值点数量记进 tools/mirror-baseline.json；以后哪个文件多了，
 *   说明新写的代码又绕过了派生 —— 失败。减少没问题（跑 --update 收紧基线）。
 *
 * 用法：
 *   node tools/lint-mirror.js            # 体检（超基线就 exit 1）
 *   node tools/lint-mirror.js --update   # 收紧基线（只减不增）
 *   node tools/lint-mirror.js --json     # 机器可读
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE_FILE = path.join(ROOT, 'tools', 'mirror-baseline.json');
const FIELDS = ['openAmt', 'claims', 'applied', 'settled', 'actualIn', 'actualOut', 'collected'];
const RE = new RegExp('\\.(' + FIELDS.join('|') + ')\\s*(=[^=]|\\+=|-=)');

function files() {
  const out = [];
  for (const d of ['src/core', 'src/app']) {
    const dir = path.join(ROOT, d);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.js')) out.push(d + '/' + f);
    }
  }
  return out;
}

function count() {
  const by = {};
  let total = 0;
  for (const f of files()) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    let n = 0;
    lines.forEach(function (l) { if (RE.test(l)) n++; });
    if (n) { by[f] = n; total += n; }
  }
  return { by: by, total: total };
}

const args = process.argv.slice(2);
const cur = count();

if (args.indexOf('--update') >= 0) {
  fs.writeFileSync(BASE_FILE, JSON.stringify(cur.by, null, 2) + '\n');
  console.log('基线已更新：' + cur.total + ' 处（' + Object.keys(cur.by).length + ' 个文件）');
  process.exit(0);
}

let base = {};
if (fs.existsSync(BASE_FILE)) base = JSON.parse(fs.readFileSync(BASE_FILE, 'utf8'));

const grown = [], shrunk = [];
const keys = new Set([].concat(Object.keys(base), Object.keys(cur.by)));
keys.forEach(function (k) {
  const a = base[k] || 0, b = cur.by[k] || 0;
  if (b > a) grown.push({ file: k, base: a, now: b });
  if (b < a) shrunk.push({ file: k, base: a, now: b });
});

if (args.indexOf('--json') >= 0) {
  console.log(JSON.stringify({ total: cur.total, baseTotal: Object.values(base).reduce((s, x) => s + x, 0), grown: grown, shrunk: shrunk }, null, 2));
} else {
  console.log('镜像字段赋值点：' + cur.total + ' 处（基线 ' + Object.values(base).reduce((s, x) => s + x, 0) + ' 处）');
  shrunk.forEach(function (x) { console.log('  ↓ 变少（可 --update 收紧）：' + x.file + ' ' + x.base + ' → ' + x.now); });
  grown.forEach(function (x) { console.log('  ✗ 变多：' + x.file + ' ' + x.base + ' → ' + x.now + '（新代码应走派生函数，不要手写镜像）'); });
}

if (grown.length) {
  console.log('\n失败：' + grown.length + ' 个文件的镜像赋值点超过基线。改走派生函数（refreshOpenAmts / refreshClaims /');
  console.log('refreshAppliedMirrors / refreshActualMirrors / allocateCollected），或确认合理后收紧基线（--update）。');
  process.exit(1);
}
if (!args.some(function (a) { return a === '--json'; })) console.log('✓ 未超基线');
