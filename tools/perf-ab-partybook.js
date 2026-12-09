#!/usr/bin/env node
/* A/B：partyBook 缓存收益。源码副本打补丁对比。 */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const ROOT=path.resolve(__dirname,'..'),N=+(process.argv[2]||20000);
const SRC=fs.readFileSync(path.join(ROOT,'src/core.js'),'utf8');
function patched(s){
  let r=s.replace('  function partyBook() {\n    var map = {};',
`  function partyBook() {
    var _pbK = dataRev + '|' + Object.keys(db.aliases || {}).length;
    var _pbC = partyBook._cache || (partyBook._cache = { k: '', v: null });
    if (_pbC.k === _pbK && _pbC.v) return _pbC.v;
    var map = {};`);
  r=r.replace('    return Object.keys(map).sort(function (a, b) { return map[b].amount - map[a].amount; }).map(function (n) { return map[n]; });\n  }',
`    _pbC.v = Object.keys(map).sort(function (a, b) { return map[b].amount - map[a].amount; }).map(function (n) { return map[n]; });
    _pbC.k = _pbK;
    return _pbC.v;
  }`);
  if(r===SRC||!/_pbC\.k === _pbK/.test(r))throw new Error('patch 失败');
  return r;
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
  const M=FB.DATA_END||FB.MONTHS[FB.MONTHS.length-1];
  // 注入 6 个 PARTY_MODS 模块
  ['income','receivable','collect','payable','invoice','verify'].forEach(kind=>{
    const fs0=FB.fields(kind),tk=(fs0[0]||{}).k||'title';
    for(let i=0;i<N;i++){
      const r={id:'SIM'+kind+i,date:FB.MONTHS[i%FB.MONTHS.length]+'-'+String(1+(i%28)).padStart(2,'0'),party:'客户'+(i%50),customer:'客户'+(i%50),supplier:'客户'+(i%50)};
      fs0.forEach(f=>{if(f.k==='date')return;if(f.type==='money'||f.type==='number')r[f.k]=Math.round(Math.random()*1e5)/100;else if(f.type==='percent')r[f.k]=Math.round(Math.random()*100);else if(!['party','customer','supplier'].includes(f.k))r[f.k]=f.k===tk?('模拟'+i):'V'+i;});
      FB.db.records[kind].push(r);
    }
  });
  const hr=()=>Number(process.hrtime.bigint())/1e6,ms=t=>Math.round((hr()-t)*10)/10;
  function b(k,fn){const t=hr();fn();console.log('  '+k.padEnd(28)+String(ms(t)).padStart(8)+' ms');}
  console.log('\n=== '+tag+' (每模块 '+N+' 条) ===');
  b('单次 partyBook()',()=>FB.partyBook());
  b('20× partyBook()',()=>{for(let i=0;i<20;i++)FB.partyBook();});
  b('单次 partyProfile()',()=>FB.partyProfile('客户1'));
  b('5× partyProfile()',()=>{for(let i=0;i<5;i++)FB.partyProfile('客户1');});
}
const P=patched(SRC);
run(load(SRC),'基线');
run(load(P),'补丁（partyBook 缓存）');
