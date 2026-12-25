#!/usr/bin/env node
/* 财务工作台 · 新建账套全流程模拟体检（v258）
 *
 * 干什么：从「新建账套」开始（blank 模式，可带期初），24 个月逐月随机录业务，
 *   每一步都过 真实入口：录单 → 派生重建（dropIndex/rebuildMonths/allocateCollected）
 *   → voucherCheck 对照 → reconcile 勾稽 → 资产负债表平衡 → closeMonth 关账，
 *   第二年 12 月自动触发年结。验的是「新账套从第一笔到年结全流程不散」：
 *   凭证 vs 单式 零差异、勾稽零失败/零告警、关账全过、年结自动完成。
 *
 * 随机业务：销售（收入+应收+当月部分收款+次月余款）、成本池↔应付（次月付一部分）、
 *   期间费用（多数实付/少数挂其他应付款）、工资（全发/部分/欠发）、固定资产购置+按月折旧、
 *   增值税申报/附加/印花/企税计提 + 次月上缴、随机手工调整凭证（计提/冲回，走提交+审核）。
 *   一半账套带期初（应收/应付/固定资产），一半纯空账。
 *
 * 用法：
 *   node tools/sim-newbook.js                        # 5 个账套（随机起始种子）
 *   node tools/sim-newbook.js --books 30 --seed 1001
 *   node tools/sim-newbook.js --books 10 --verbose
 * 失败即退出码 1，并打印 seed / 月份 / 哪张表对不上，重跑同 seed 可复现。
 */
'use strict';
const vm = require('vm');
const fs = require('fs');
const path = require('path');

function argNum(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  if (v == null || v.startsWith('--')) return dflt;
  const n = Number(v);
  return isFinite(n) && n >= 0 ? n : dflt;
}
const OPT = {
  books: argNum('books', 5),
  seed: (process.argv.indexOf('--seed') >= 0) ? argNum('seed', 1) : Math.floor(Math.random() * 1e8),
  verbose: process.argv.includes('--verbose')
};

/* ---------- 加载核心（同 tools/unit.js / sim-data.js：真源码 + 假 localStorage） ---------- */
const store = Object.create(null);
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  key: i => Object.keys(store)[i],
  get length() { return Object.keys(store).length; }
};
const ctx = {
  console, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite,
  Object, Array, String, Number, Boolean, RegExp, Error,
  setTimeout, clearTimeout, TextEncoder, TextDecoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
ctx.navigator = { userAgent: 'node' };
vm.createContext(ctx);
vm.runInContext(require('./src-join').core(), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;
FB.init();
const { generateBook } = require('./lib-simbook');

function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function mAbs(m) { const p = String(m).split('-'); return (+p[0]) * 12 + (+p[1]) - 1; }
function mAdd(m, k) { const t = mAbs(m) + k; return Math.floor(t / 12) + '-' + pad2(t % 12 + 1); }
function hash(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const r2 = x => Math.round((+x || 0) * 100) / 100;

{/* 造数逻辑已抽到 tools/lib-simbook.js（v270），这里只保留 CLI 包装 */}

/* ---------- CLI ---------- */
if (require.main === module) {
  const t0 = Date.now();
  let fails = 0, adj = 0, months = 0;
  const bad = [];
  for (let b = 0; b < OPT.books; b++) {
    const seed = OPT.seed + b * 7919;
    let rep;
    try { rep = generateBook(FB, seed, {}); }
    catch (e) {
      fails++; bad.push('seed=' + seed + ' 抛异常 ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join(' | '));
      continue;
    }
    adj += rep.adj || 0; months += rep.months || 0;
    if (rep.fails.length || rep.vcDiff || rep.notes || rep.rcFail || rep.rcWarn || rep.closeFail) {
      fails++;
      bad.push('seed=' + seed + ' ' + JSON.stringify(rep.fails.slice(0, 3)));
    }
  }
  if (bad.length) {
    console.log('\n✗ 新建账套模拟：' + fails + ' / ' + OPT.books + ' 个账套失败');
    bad.slice(0, 12).forEach(x => console.log('  ' + x));
    process.exit(1);
  }
  console.log('✓ 新建账套模拟：' + OPT.books + ' 个账套 × ' + (months / OPT.books) + ' 个月全部通过' +
    '（调整凭证 ' + adj + ' 张，耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's，起始 seed ' + OPT.seed + '）');
}
module.exports = { generateBook };
