#!/usr/bin/env node
/**
 * 五档底色深浅：中间两档是插值算出来的，不是手调的。
 *
 *   node tools/css-levels.js            只打印将要生成的变量组（干跑）
 *   node tools/css-levels.js --apply    写回 src/css.css（替换/插入这两个块）
 *   node tools/css-levels.js --check    校验 css 里的块与重新算的一致（CI 用，不一致 exit 1）
 *   node tools/css-levels.js --json     机器可读
 *
 * 轴：day（浅色，:root）→ paper-lite（day 与 paper 中点）→ paper（护眼米纸）→
 *     paper-warm（paper 与 parchment 中点）→ parchment（羊皮纸）
 * 生成完请接着跑 node tools/contrast.js —— 只有体检过了才准入库。
 */
const fs = require('fs');
const path = require('path');

const CSS = path.join(__dirname, '..', 'src', 'css.css');
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const CHECK = args.includes('--check');
const JSONOUT = args.includes('--json');

const css = fs.readFileSync(CSS, 'utf8');

function blockOf(sel) {
  const i = css.indexOf(sel + '{');
  if (i < 0) return null;
  let j = i + sel.length + 1, d = 1;
  for (; j < css.length; j++) {
    if (css[j] === '{') d++;
    else if (css[j] === '}') { d--; if (d === 0) return { body: css.slice(i + sel.length + 1, j), end: j + 1 }; }
  }
  return null;
}
function varsOf(body) {
  const o = {};
  String(body).replace(/--([\w-]+)\s*:\s*([^;]+);/g, (m, k, v) => { o[k] = v.trim(); return m; });
  return o;
}
function parse(c) {
  c = String(c).trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16), null];
  if (/^#[0-9a-f]{3}$/i.test(c)) return [parseInt(c[1] + c[1], 16), parseInt(c[2] + c[2], 16), parseInt(c[3] + c[3], 16), null];
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(c);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? null : +m[4]];
  return null;
}
const h2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
function mix(a, b, t) {
  const A = parse(a), B = parse(b);
  if (!A || !B) return b;                       // 非颜色值（字体、圆角）取后一个
  const out = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
  if (A[3] !== null && B[3] !== null) return 'rgba(' + out.map(Math.round).join(',') + ',' + (+(A[3] + (B[3] - A[3]) * t).toFixed(3)) + ')';
  return '#' + out.map(h2).join('');
}

const dayB = blockOf(':root'), paperB = blockOf('html[data-theme="paper"]'), parB = blockOf('html[data-theme="parchment"]');
if (!dayB || !paperB || !parB) { console.error('css 里找不到 :root / paper / parchment 变量组'); process.exit(1); }
const day = varsOf(dayB.body), paper = varsOf(paperB.body), par = varsOf(parB.body);
const keys = [...new Set([...Object.keys(paper), ...Object.keys(par)])];

function build(other, t) {
  const out = [];
  keys.forEach((k) => {
    const a = paper[k] !== undefined ? paper[k] : day[k];
    if (a === undefined) return;
    const b = other[k] !== undefined ? other[k] : a;
    out.push('--' + k + ':' + mix(a, b, t) + ';');
  });
  return out.join('');
}
const lite = build(day, 0.5);   // day  ↔ paper
const warm = build(par, 0.5);   // paper ↔ parchment
const mk = (sel, body) => 'html[data-theme="' + sel + '"]{color-scheme:light;' + body + '}';
const liteBlock = mk('paper-lite', lite);
const warmBlock = mk('paper-warm', warm);

function norm(s) { return String(s).replace(/\s+/g, '').replace(/;/g, ';'); }
const curLite = blockOf('html[data-theme="paper-lite"]');
const curWarm = blockOf('html[data-theme="paper-warm"]');
const okLite = curLite && norm(curLite.body) === norm('color-scheme:light;' + lite);
const okWarm = curWarm && norm(curWarm.body) === norm('color-scheme:light;' + warm);

if (JSONOUT) {
  console.log(JSON.stringify({ lite: { vars: lite.split(';').length - 1, inSync: !!okLite, block: liteBlock }, warm: { vars: warm.split(';').length - 1, inSync: !!okWarm, block: warmBlock }, totalVars: keys.length }, null, 2));
} else if (CHECK) {
  const bad = [];
  if (!okLite) bad.push('paper-lite 与插值结果不一致');
  if (!okWarm) bad.push('paper-warm 与插值结果不一致');
  if (bad.length) {
    console.error('✗ ' + bad.join('；') + '\n  跑 node tools/css-levels.js --apply 重新生成');
    process.exit(1);
  }
  console.log('✓ 两个插值档与重算结果一致（' + keys.length + ' 个变量 · 各 ' + (lite.split(';').length - 1) + ' 个）');
} else if (APPLY) {
  let out = css;
  const paperEnd = paperB.end;
  // 先删旧的（如果有），再统一插入：lite 在 parchment 前，warm 在 parchment 后
  if (curLite) { const i = out.indexOf('html[data-theme="paper-lite"]{'); out = out.slice(0, i) + out.slice(curLite.end); }
  const parNow = out.indexOf('html[data-theme="parchment"]{');
  let d = 1, e = parNow + 'html[data-theme="parchment"]{'.length;
  for (; e < out.length; e++) { if (out[e] === '{') d++; else if (out[e] === '}') { d--; if (d === 0) break; } }
  const parEndNow = e + 1;
  const curWarm2 = out.indexOf('html[data-theme="paper-warm"]{');
  if (curWarm2 >= 0) {
    let d2 = 1, e2 = curWarm2 + 'html[data-theme="paper-warm"]{'.length;
    for (; e2 < out.length; e2++) { if (out[e2] === '{') d2++; else if (out[e2] === '}') { d2--; if (d2 === 0) break; } }
    out = out.slice(0, curWarm2) + out.slice(e2 + 1);
  }
  out = out.slice(0, parEndNow) + '\n' + warmBlock + out.slice(parEndNow);
  const parNow2 = out.indexOf('html[data-theme="parchment"]{');
  out = out.slice(0, parNow2) + liteBlock + '\n' + out.slice(parNow2);
  fs.writeFileSync(CSS, out);
  console.log('✓ 已写回 src/css.css（' + keys.length + ' 个变量 × 2 档）\n  接着跑 node tools/contrast.js 看体检');
} else {
  console.log('干跑：' + keys.length + ' 个变量 × 2 档（加 --apply 写回，--check 校验）');
  console.log('\n' + liteBlock.slice(0, 200) + ' …');
  console.log('\n' + warmBlock.slice(0, 200) + ' …');
}
