#!/usr/bin/env node
/* A/B：批量写保护（v78）。两个 vm 各跑同一次 400 行对账单导入。
 * 基线 = 把 v78 的三处保护全部反向（逐条 syncCollected / 逐条 rebase / 逐条 rebuild+save），
 * 并去掉 importStatement 的 batch 标记 —— 即 v77 的行为。
 * 胜负只看两件事：耗时，以及导入后余额/勾稽是否与升级前一致。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..'), ROWS = +(process.argv[2] || 400);
const SRC = fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8');

function makeBaseline(s) {
  let r = s;
  // 1) addRecord：不再区分 batch，逐条 syncCollected
  r = r.replace(`      if (opt.batch) _batchCollectedMonths[_mk] = 1;
      else syncCollected(_mk);`, `      syncCollected(_mk);`);
  // 2) syncActualFlow：逐条 rebase
  r = r.replace(/if \(!batch\) rebaseCashSeries\(\);/g, 'rebaseCashSeries();');
  // 3) addRecord：逐条 rebuildMonths + save
  r = r.replace('    if (!opt.batch) { rebuildMonths(); save(); }', '    { rebuildMonths(); save(); }');
  // 4) 去掉所有 batch 标记（回到 v77：importStatement 内本来就没有）
  r = r.replace(/, batch: true \}\);/g, ' });').replace(/\{ batch: true, silent: true, noUndo: true \}/g, '{ silent: true, noUndo: true }');
  if (r === s) throw new Error('baseline patch 无变化');
  if (/_batchCollectedMonths\[_mk\]/.test(r)) throw new Error('baseline 未去掉 batch 分支');
  return r;
}

function load(src) {
  const store = Object.create(null);
  const localStorage = { getItem:k=>(k in store?store[k]:null), setItem:(k,v)=>{store[k]=String(v);}, removeItem:k=>{delete store[k];}, key:i=>Object.keys(store)[i], get length(){return Object.keys(store).length;} };
  const ctx = { console:{log(){},warn(){},error(){}}, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite, Object, Array, String, Number, Boolean, RegExp, Error, setTimeout, clearTimeout, TextEncoder, TextDecoder, atob:s=>Buffer.from(s,'base64').toString('binary'), localStorage };
  ctx.window=ctx; ctx.self=ctx; ctx.globalThis=ctx;
  ctx.document={addEventListener(){},createElement:()=>({style:{},setAttribute(){},appendChild(){}}),body:{appendChild(){}},querySelector:()=>null,querySelectorAll:()=>[]};
  ctx.navigator={userAgent:'node'};
  vm.createContext(ctx);
  vm.runInContext(src,ctx,{filename:'core.js'});
  return ctx.window.FB;
}

const MODE = process.argv[3] || 'stmt';

function scenario(FB) {
  FB.init();
  FB.newBook('批量导入A/B');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  const hr = () => Number(process.hrtime.bigint()) / 1e6;
  const t = hr();
  let res = {};
  if (MODE === 'cashflow') {
    // 收支流水：一半收入一半支出，都带实际到账/付款 → 触发 syncActualFlow
    const rows = [];
    for (let i = 0; i < ROWS; i++) {
      rows.push({ date: '2026-08-' + String(1 + (i % 28)).padStart(2, '0'),
        title: '流水' + i, party: '往来' + String(i).padStart(4, '0'),
        amount: 500 + i, dir: i % 2 ? '收' : '付' });
    }
    res = FB.importCashFlow(rows, { month: '2026-08' });
  } else if (MODE === 'recon') {
    const aoa = [['客户', '本期应收', '本期实收', '业务日期', '约定回款日', '备注']];
    for (let i = 0; i < ROWS; i++) {
      aoa.push(['客户' + String(i).padStart(4, '0'), 1000 + i * 10, 400 + i, '2026-08-05', '2026-08-31', '']);
    }
    res = FB.importMonthlyRecon('receivable', aoa, { month: '2026-08' });
  } else {
    const rows = [];
    for (let i = 0; i < ROWS; i++) {
      rows.push({ party: '客户' + String(i).padStart(4, '0'),
        open: '', added: 1000 + i * 10, cleared: 400 + i, close: '' });
    }
    res = FB.importStatement(rows, { kind: 'receivable', month: '2026-08' });
  }
  const ms = Math.round((hr() - t) * 10) / 10;
  // 一致性抽查：余额、回款、勾稽
  const snap = {
    ms,
    ok: !!res.ok,
    added: res.created && res.created.added,
    cleared: res.created && res.created.cleared,
    recvBal: FB.balanceOf('receivable', '2026-08'),
    cashBal: FB.balanceOf('fund', '2026-08'),
    incomeCollected: (FB.monthly('income', '2026-08') || []).reduce((a, r) => a + (+r.collected || 0), 0),
    fundCount: (FB.records('fund') || []).length,
    recvCount: (FB.records('receivable') || []).length,
    failCross: FB.reconcile('2026-08').failedCross
  };
  return snap;
}

const log = console.log.bind(console);
const base = scenario(load(makeBaseline(SRC)));
const now = scenario(load(SRC));
log('\n=== 批量导入 A/B（' + MODE + '，' + ROWS + ' 行）===');
log('  基线（v77 逐条路径）  ' + String(base.ms).padStart(9) + ' ms');
log('  v78 批量保护          ' + String(now.ms).padStart(9) + ' ms');
log('  提速倍数              ' + String(Math.round(base.ms / Math.max(now.ms, 0.1) * 10) / 10).padStart(9) + ' ×');
log('\n=== 一致性（必须完全相等）===');
let diff = 0;
Object.keys(base).forEach(function (k) {
  if (k === 'ms') return;
  const same = JSON.stringify(base[k]) === JSON.stringify(now[k]);
  if (!same) diff++;
  log('  ' + k.padEnd(16) + String(base[k]).padStart(12) + ' → ' + String(now[k]).padStart(12) + (same ? '  ✓' : '  ✗'));
});
log('\n' + (diff ? '✗ 有 ' + diff + ' 项不一致' : '✓ 全部一致'));
process.exitCode = diff ? 1 : 0;
