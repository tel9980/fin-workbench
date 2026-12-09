#!/usr/bin/env node
/* A/B：dataQuality 边扫描边截断（只保留前 cap 条）的收益。源码副本对比。 */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const ROOT=path.resolve(__dirname,'..'),N=+(process.argv[2]||20000);
const SRC=fs.readFileSync(path.join(ROOT,'src/core.js'),'utf8');
function patched(s){
  let r=s
    .replace('        if (sig[s]) dupes.push(', '        if (sig[s]) dupes.push('); // no-op anchor
  // 改 push 为「不满 cap 才 push」
  r=r.replace(
    "      var push = function (type, msg) {\n          issues.push({ k: k, id: r.id, title: r.title || '', type: type, msg: msg });\n        };",
    "      var push = function (type, msg) {\n          issueCount++;\n          if (issues.length < cap) issues.push({ k: k, id: r.id, title: r.title || '', type: type, msg: msg });\n        };");
  r=r.replace(
    "if (sig[s]) dupes.push({ k: k, id: r.id, title: r.title || '', type: 'dupe', msg: '与「' + (sig[s].title || '另一条') + '」同日期同事项同单位同金额，可能是重复录入' });",
    "if (sig[s]) { dupeCount++; if (dupes.length < cap) dupes.push({ k: k, id: r.id, title: r.title || '', type: 'dupe', msg: '与「' + (sig[s].title || '另一条') + '」同日期同事项同单位同金额，可能是重复录入' }); }");
  r=r.replace("    var issues = [], dupes = [], checked = 0;", "    var cap = limit || 60;\n    var issues = [], dupes = [], checked = 0, issueCount = 0, dupeCount = 0;");
  r=r.replace("    var cap = limit || 60;\n    return {", "    return {");
  r=r.replace("      issueCount: issues.length,", "      issueCount: issueCount,");
  r=r.replace("      dupeCount: dupes.length,", "      dupeCount: dupeCount,");
  r=r.replace("      ok: !issues.length && !dupes.length", "      ok: !issueCount && !dupeCount");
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
function run(FB,tag,dirty){
  FB.init();
  const M=FB.DATA_END||FB.MONTHS[FB.MONTHS.length-1];
  const fs0=FB.fields('income'),tk=(fs0[0]||{}).k||'title';
  for(let i=0;i<N;i++){
    const r={id:'SIM'+i,date:FB.MONTHS[i%FB.MONTHS.length]+'-'+String(1+(i%28)).padStart(2,'0')};
    fs0.forEach(f=>{if(f.k==='date')return;if(f.type==='money'||f.type==='number')r[f.k]=(dirty&&i%2===0)?-999:Math.round(Math.random()*1e5)/100;else r[f.k]=f.k===tk?('模拟'+i):'V'+i;});
    FB.db.records.income.push(r);
  }
  const hr=()=>Number(process.hrtime.bigint())/1e6;
  const t=hr(),q=FB.dataQuality(40),d=Math.round((hr()-t)*10)/10;
  console.log('  '+tag.padEnd(12)+String(d).padStart(8)+' ms  issueCount='+q.issueCount+' issues.length='+q.issues.length+' dupeCount='+q.dupeCount+' ok='+q.ok);
  return {d,q};
}
const P=patched(SRC);
if(P===SRC||!/issueCount\+\+/.test(P)) throw new Error('patch 失败');
console.log('=== dataQuality A/B（'+N+' 条）===');
console.log('--- 干净数据 ---');
const a1=run(load(SRC),'基线',false), b1=run(load(P),'截断',false);
console.log('--- 脏数据（半数负数，制造海量 issue）---');
const a2=run(load(SRC),'基线',true), b2=run(load(P),'截断',true);
console.log('\n=== 收益 ===');
console.log('  干净: '+a1.d+' → '+b1.d+' ms (省 '+Math.round((1-b1.d/a1.d)*100)+'%)');
console.log('  脏:   '+a2.d+' → '+b2.d+' ms (省 '+Math.round((1-b2.d/a2.d)*100)+'%)');
console.log('  一致性: 干净 issueCount '+a1.q.issueCount+'/'+b1.q.issueCount+' 脏 '+a2.q.issueCount+'/'+b2.q.issueCount+' 显示条数 '+a2.q.issues.length+'/'+b2.q.issues.length);
