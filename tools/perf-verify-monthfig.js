#!/usr/bin/env node
/* 验证已落地 monthFigures 缓存的真实收益：当前 src/core.js vs 反向去掉缓存的副本 */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const ROOT=path.resolve(__dirname,'..'),N=+(process.argv[2]||20000);
const SRC=fs.readFileSync(path.join(ROOT,'src/core.js'),'utf8');
// 反向 patch：把缓存命中 early-return 去掉，且每次都全量算（去掉存/取）
function uncache(s){
  s=s.replace(/    var _mfEnv =[\s\S]*?    if \(_mfC\.m\[month\]\) return _mfC\.m\[month\];\n/,'');
  s=s.replace('    var _mfOut = {','    var _mfOut = {');
  s=s.replace(/    _mfC\.m\[month\] = _mfOut;\n    return _mfOut;/,'    return _mfOut;');
  return s;
}
function load(src){
  const store=Object.create(null);
  const localStorage={getItem:k=>(k in store?store[k]:null),setItem:(k,v)=>{store[k]=String(v);},removeItem:k=>{delete store[k];},key:i=>Object.keys(store)[i],get length(){return Object.keys(store).length;}};
  const ctx={console:{log(){},warn(){},error(){}},Date,Math,JSON,parseInt,parseFloat,isNaN,isFinite,Object,Array,String,Number,Boolean,RegExp,Error,setTimeout,clearTimeout,TextEncoder,TextDecoder,atob:s=>Buffer.from(s,'base64').toString('binary'),localStorage};
  ctx.window=ctx;ctx.self=ctx;ctx.globalThis=ctx;
  ctx.document={addEventListener(){},createElement:()=>({style:{},setAttribute(){},appendChild(){}}),body:{appendChild(){}},querySelector:()=>null,querySelectorAll:()=>[]};
  ctx.navigator={userAgent:'node'};
  vm.createContext(ctx);vm.runInContext(src,ctx,{filename:'core.js'});
  return ctx.window.FB;
}
function run(FB,tag){
  FB.init();
  const M=FB.DATA_END||FB.MONTHS[FB.MONTHS.length-1],MONTHS=FB.MONTHS,from=MONTHS[Math.max(0,MONTHS.length-6)];
  const fs0=FB.fields('income'),tk=(fs0[0]||{}).k||'title';
  for(let i=0;i<N;i++){
    const r={id:'SIM'+i,date:MONTHS[i%MONTHS.length]+'-'+String(1+(i%28)).padStart(2,'0')};
    fs0.forEach(f=>{if(f.k==='date')return;if(f.type==='money'||f.type==='number')r[f.k]=Math.round(Math.random()*1e5)/100;else if(f.type==='percent')r[f.k]=Math.round(Math.random()*100);else r[f.k]=f.k===tk?('模拟'+i):'V'+i;});
    FB.db.records.income.push(r);
  }
  const hr=()=>Number(process.hrtime.bigint())/1e6,ms=t=>Math.round((hr()-t)*10)/10,out={};
  function b(k,fn){const t=hr();fn();out[k]=ms(t);}
  b('100× incomeStatement',()=>{for(let i=0;i<100;i++)FB.incomeStatement(M);});
  b('50× incomeStatementRange',()=>{for(let i=0;i<50;i++)FB.incomeStatementRange(from,M);});
  b('30× yearNetProfit',()=>{for(let i=0;i<30;i++)FB.yearNetProfit(M.slice(0,4));});
  console.log('\n=== '+tag+' ===');Object.keys(out).forEach(k=>console.log('  '+k.padEnd(28)+String(out[k]).padStart(8)+' ms'));
  return out;
}
// 先验证反向 patch 成功去掉了缓存
const UN=uncache(SRC);
if(UN===SRC||/_mfEnv/.test(UN)) throw new Error('uncache 失败');
const a=run(load(UN),'无缓存（反向 patch）');
const b=run(load(SRC),'已落地缓存');
console.log('\n=== 收益 ===');
Object.keys(a).forEach(k=>console.log('  '+k.padEnd(28)+a[k]+' → '+b[k]+' ms (省 '+Math.round((1-b[k]/a[k])*100)+'%)'));
