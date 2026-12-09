#!/usr/bin/env node
/* 真实 A/B：在源码副本上给 monthFigures 加缓存，两个 vm 分别跑同负载对比。
 * 缓存键 (month, dataRev)，dataRev 变更自动失效（与 allocateCollected 同策略）。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..'), N = +(process.argv[2] || 20000);
const ORIG = fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8');
const CACHE_HEAD = `function monthFigures(month) {
    var MF = monthFigures._c || (monthFigures._c = { rev: -1, m: {} });
    if (MF.rev === dataRev && Object.prototype.hasOwnProperty.call(MF.m, month)) return MF.m[month];`;
const CACHE_TAIL = `      incomeTax: r2(incomeTax), netProfit: netProfit
    };
    if (!monthFigures._c) monthFigures._c = { rev: -1, m: {} };
    if (monthFigures._c.rev !== dataRev) { monthFigures._c.rev = dataRev; monthFigures._c.m = {}; }
    monthFigures._c.m[month] = __mfResult;
    return __mfResult;
  }`;
function makeCached(src) {
  let s = src.replace('function monthFigures(month) {', CACHE_HEAD);
  // return 对象 → 先赋给 __mfResult
  s = s.replace('    return {\n      rev: rev, cost: costAll, expense: periodExpense, payroll: r2(payroll),',
                '    var __mfResult = {\n      rev: rev, cost: costAll, expense: periodExpense, payroll: r2(payroll),');
  s = s.replace(`      incomeTax: r2(incomeTax), netProfit: netProfit
    };
  }`, CACHE_TAIL);
  if (s === src || !/__mfResult/.test(s) || !/_c \|\|/.test(s)) throw new Error('patch 失败');
  return s;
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
function run(FB, tag) {
  FB.init();
  const M=FB.DATA_END||FB.MONTHS[FB.MONTHS.length-1], MONTHS=FB.MONTHS;
  const from=MONTHS[Math.max(0,MONTHS.length-6)];
  const fs0=FB.fields('income'), tk=(fs0[0]||{}).k||'title';
  for(let i=0;i<N;i++){
    const r={id:'SIM'+i,date:MONTHS[i%MONTHS.length]+'-'+String(1+(i%28)).padStart(2,'0')};
    fs0.forEach(f=>{if(f.k==='date')return; if(f.type==='money'||f.type==='number')r[f.k]=Math.round(Math.random()*1e5)/100; else if(f.type==='percent')r[f.k]=Math.round(Math.random()*100); else r[f.k]=f.k===tk?('模拟'+i):'V'+i;});
    FB.db.records.income.push(r);
  }
  const hr=()=>Number(process.hrtime.bigint())/1e6, ms=t=>Math.round((hr()-t)*10)/10;
  const log=console.log.bind(console), out={};
  function bench(k,fn){const t=hr();fn();out[k]=ms(t);}
  log('\n=== '+tag+' ('+N+' 条, M='+M+') ===');
  bench('100× onePager', ()=>{for(let i=0;i<100;i++)FB.onePager(M);});
  bench('100× incomeStatement', ()=>{for(let i=0;i<100;i++)FB.incomeStatement(M);});
  bench('50× incomeStatementRange(6月)', ()=>{for(let i=0;i<50;i++)FB.incomeStatementRange(from,M);});
  bench('30× yearNetProfit', ()=>{for(let i=0;i<30;i++)FB.yearNetProfit(M.slice(0,4));});
  Object.keys(out).forEach(k=>log('  '+k.padEnd(32)+String(out[k]).padStart(9)+' ms'));
  return out;
}
const a = run(load(ORIG), '基线（无缓存）');
const b = run(load(makeCached(ORIG)), '补丁（monthFigures 缓存）');
const log=console.log.bind(console);
log('\n=== 收益 ===');
Object.keys(a).forEach(k=>{const pct=Math.round((1-b[k]/a[k])*100);log('  '+k.padEnd(32)+a[k]+' → '+b[k]+' ms  (省 '+pct+'%)');});
