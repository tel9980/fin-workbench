#!/usr/bin/env node
/* Service Worker 缓存版本号 —— 跟着 package.json 的版本走。
 *
 * 为什么要有它：sw.js 里 `const CACHE = 'finwb-v7.1'` 从 v7 一直没动到 v96，
 * 而它的注释写着「每次发版改 CACHE 版本号即可让旧缓存自动清掉」。
 * 结果就是：用户浏览器装着老 SW，activate 时删的是「不等于当前 CACHE」的缓存，
 * 但当前 CACHE 一直叫 v7.1 —— 发版后旧页面继续从缓存里返回，用户以为没更新。
 * 靠人记着改，迟早还会忘；这里把它变成构建的一步 + CI 的一道断言。
 *
 * 用法：
 *   node tools/sw-version.js          把 CACHE 写成当前版本（build.js 会自动调）
 *   node tools/sw-version.js --check  只比对，不一致就红（npm test 用）
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SW = path.join(ROOT, 'deploy/static/sw.js');
const RE = /(const CACHE = ')([^']*)(';)/;

function want() {
  let v = '0.0.0';
  try { v = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch (e) { }
  return 'finwb-v' + v;
}

function read() {
  if (!fs.existsSync(SW)) return null;
  return fs.readFileSync(SW, 'utf8');
}

/* 返回 { changed, cur, want }；找不到 CACHE 行时抛错（改了写法就得同步改这里，别静默跳过） */
function apply() {
  const src = read();
  if (src == null) throw new Error('找不到 deploy/static/sw.js');
  const m = src.match(RE);
  if (!m) throw new Error("sw.js 里找不到 `const CACHE = '…';`（写法变了就同步改 tools/sw-version.js）");
  const w = want();
  if (m[2] === w) return { changed: false, cur: m[2], want: w };
  fs.writeFileSync(SW, src.replace(RE, '$1' + w + '$3'), 'utf8');
  return { changed: true, cur: m[2], want: w };
}

function check() {
  const src = read();
  if (src == null) return { ok: false, msg: '找不到 deploy/static/sw.js' };
  const m = src.match(RE);
  if (!m) return { ok: false, msg: "sw.js 里找不到 `const CACHE = '…';`" };
  const w = want();
  if (m[2] === w) return { ok: true, msg: 'sw.js 的 CACHE = ' + m[2] };
  return {
    ok: false,
    msg: 'sw.js 的 CACHE = ' + m[2] + '，应为 ' + w +
      '\n  发版不改它，用户浏览器会用旧缓存一直显示老页面。跑一次 node build.js 即可（它会自动同步）。'
  };
}

module.exports = { apply, check, want };

if (require.main === module) {
  if (process.argv.includes('--check')) {
    const r = check();
    console.log((r.ok ? '✓ ' : '✗ ') + r.msg);
    process.exit(r.ok ? 0 : 1);
  } else {
    try {
      const r = apply();
      console.log(r.changed ? '已更新 sw.js 的 CACHE：' + r.cur + ' → ' + r.want : 'sw.js 的 CACHE 已是最新（' + r.cur + '）');
    } catch (e) {
      console.error('✗ ' + e.message);
      process.exit(1);
    }
  }
}
