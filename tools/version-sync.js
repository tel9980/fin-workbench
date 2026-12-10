#!/usr/bin/env node
/* 版本号一致性：三处必须对齐，否则「这个 bug 是哪个版本」永远说不清。
 *   1. src/core/ 里的 VERSION（运行时真版本，界面上也显示它；源码已按章节切片）
 *   2. package.json 的 version（工具链看到的）
 *   3. 优化方案.md 里最新的「## vNN 实施记录」标题
 * 只比对主版本号（85 对 85.0.0），小节号不参与 —— 免得每次小修都要改三处。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

/* v95 P2-1：VERSION 在 src/core/00-常量.js 里（源码已切片），用拼接结果读 */
const coreSrc = require('./src-join').core();
const mCore = coreSrc.match(/var\s+VERSION\s*=\s*(\d+)/);
const pkg = JSON.parse(read('package.json'));
const plan = read('优化方案.md');
const planVers = [...plan.matchAll(/^##\s+v(\d+)(?:\.\d+)?\s/gm)].map((m) => +m[1]);

const vCore = mCore ? +mCore[1] : null;
const vPkg = parseInt(String(pkg.version).split('.')[0], 10);
const vPlan = planVers.length ? Math.max(...planVers) : null;

const rows = [
  ['src/core VERSION', vCore],
  ['package.json version', vPkg],
  ['优化方案.md 最新章节', vPlan]
];
const bad = rows.filter((r) => r[1] !== vCore);

console.log('版本号一致性：');
rows.forEach((r) => console.log('  ' + (r[1] === vCore ? '✓' : '✗') + ' ' + r[0] + ' = ' + r[1]));
if (bad.length) {
  console.log('\n不一致：以 src/core/ 里的 VERSION=' + vCore + ' 为准，把其余 ' + bad.length + ' 处改成同一个数。');
  process.exit(1);
}
console.log('全部对齐（v' + vCore + '）');
