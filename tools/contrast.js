#!/usr/bin/env node
/* ============================================================
 * tools/contrast.js —— 配色对比度体检（v21）
 *
 * 读 src/css.css 里三套主题变量（:root=浅色 / html[data-theme="paper"]=护眼米纸 /
 * html[data-theme="night"]=夜间），按 WCAG 2.1 相对亮度公式算关键配对的对比度，
 * 逐条对照阈值。不达标就 exit 1，CI 里当门禁用。
 *
 * 用法：
 *   node tools/contrast.js            # 报告 + 断言
 *   node tools/contrast.js --json     # 只输出 JSON
 *   node tools/contrast.js --verbose  # 连达标的也逐行列出
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const CSS = path.join(__dirname, '..', 'src', 'css.css');
const css = fs.readFileSync(CSS, 'utf8');

/* ---------- 1. 取三套主题的变量表 ---------- */

function blockOf(selector, from) {
  // 用正则在「规则头」上匹配：注释里也会出现 html[data-theme="paper"] 这样的字样，
  // 用 indexOf 会先撞到注释，取到错误的块（v21 第一次跑就踩了这个坑）。
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(esc + '\\s*\\{').exec(from);
  if (!m) return '';
  const open = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = open; i < from.length; i++) {
    if (from[i] === '{') depth++;
    else if (from[i] === '}') {
      depth--;
      if (depth === 0) return from.slice(open + 1, i);
    }
  }
  return '';
}

function varsOf(block) {
  const out = {};
  const re = /--([\w-]+)\s*:\s*([^;{}]+)/g;
  let m;
  while ((m = re.exec(block))) out[m[1]] = m[2].trim();
  return out;
}

const base = varsOf(blockOf(':root', css));
const paper = Object.assign({}, base, varsOf(blockOf('html[data-theme="paper"]', css)));
const night = Object.assign({}, base, varsOf(blockOf('html[data-theme="night"]', css)));
const parchment = Object.assign({}, base, varsOf(blockOf('html[data-theme="parchment"]', css)));
// v21.3：两个插值档（由 node tools/css-levels.js 生成，与 css 里的块一一对应）
const lite = Object.assign({}, base, varsOf(blockOf('html[data-theme="paper-lite"]', css)));
const warm = Object.assign({}, base, varsOf(blockOf('html[data-theme="paper-warm"]', css)));
const THEMES = { day: base, lite: lite, paper: paper, warm: warm, parchment: parchment, night: night };

/* ---------- 2. WCAG 对比度 ---------- */

function parseColor(v) {
  if (!v) return null;
  v = String(v).trim();
  let m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) {
    const h = m[1];
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  }
  m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m) {
    const h = m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(v);
  if (m) return [+m[1], +m[2], +m[3]];
  // var(--x) 形式不解析：变量表里的值都是裸色
  return null;
}

function chan(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function lum(rgb) {
  return 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
}
function ratio(fg, bg) {
  const a = parseColor(fg), b = parseColor(bg);
  if (!a || !b) return null;
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/* ---------- 3. 断言表 ----------
 * min 的取值依据：正文压到 10~13（不刺眼也看得清）；次要/弱化按 WCAG AA 上调一档；
 * 语义文字与按钮白字按 4.5（AA 正文）；交互边框按 3（WCAG 1.4.11 非文字对比）。 */
const CHECKS = [
  { name: '正文 on 卡片', fg: 'ink', bg: 'card', min: 10, note: '过大反而刺眼' },
  { name: '正文 on 页面底', fg: 'ink', bg: 'bg', min: 9 },
  { name: '次要文字 on 卡片', fg: 'ink-2', bg: 'card', min: 6 },
  { name: '弱化文字 on 页面底', fg: 'ink-3', bg: 'bg', min: 4.5 },
  { name: '浅提示 on 卡片', fg: 'ink-4', bg: 'card', min: 3.2 },
  { name: '品牌文字 on 卡片', fg: 'brand-text', bg: 'card', min: 4.5 },
  { name: '红字 on 卡片', fg: 'red-text', bg: 'card', min: 4.5 },
  { name: '橙字 on 卡片', fg: 'amber-text', bg: 'card', min: 4.5 },
  { name: '蓝字 on 卡片', fg: 'blue-text', bg: 'card', min: 4.5 },
  { name: '紫字 on 卡片', fg: 'purple-text', bg: 'card', min: 4.5 },
  { name: '按钮白字 on 品牌深绿', fg: 'on-dark', bg: 'green-600', min: 4.5 },
  { name: '输入框边框 on 卡片', fg: 'line-input', bg: 'card', min: 3, note: 'WCAG 1.4.11' },
  { name: '侧栏文字 on 侧栏底', fg: 'side-ink', bg: 'side-c', min: 7 }
];

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const verbose = argv.includes('--verbose');

const rows = [];
const fails = [];
Object.keys(THEMES).forEach(function (tk) {
  CHECKS.forEach(function (c) {
    const vars = THEMES[tk];
    const fg = vars[c.fg], bg = vars[c.bg];
    const r = ratio(fg, bg);
    const ok = r !== null && r >= c.min;
    const row = { theme: tk, name: c.name, fg: c.fg, bg: c.bg, fgVal: fg, bgVal: bg, ratio: r, min: c.min, ok: ok };
    rows.push(row);
    if (!ok) fails.push(row);
  });
});

if (asJson) {
  console.log(JSON.stringify({ rows: rows, fails: fails }, null, 2));
} else {
  console.log('配色对比度体检 · WCAG 2.1（读 src/css.css 的三套主题变量）\n');
  const byTheme = {};
  rows.forEach(function (r) { (byTheme[r.theme] = byTheme[r.theme] || []).push(r); });
  const label = { day: '浅色 day', lite: '米纸偏浅 paper-lite', paper: '护眼米纸 paper', warm: '米纸偏暖 paper-warm', parchment: '羊皮纸 parchment', night: '夜间 night' };
  Object.keys(byTheme).forEach(function (tk) {
    console.log('【' + (label[tk] || tk) + '】');
    byTheme[tk].forEach(function (r) {
      if (!r.ok || verbose) {
        const s = r.ratio === null ? '(变量缺失)' : r.ratio.toFixed(2) + ':1';
        console.log('  ' + (r.ok ? '✓' : '✗') + ' ' + r.name.padEnd(22, ' ') + s.padStart(9) +
          '  ≥' + String(r.min).padStart(4) + (r.ok ? '' : '   ' + r.fgVal + ' on ' + r.bgVal + (r.note ? '（' + r.note + '）' : '')));
      }
    });
    const bad = byTheme[tk].filter(function (r) { return !r.ok; }).length;
    console.log('  —— ' + (byTheme[tk].length - bad) + '/' + byTheme[tk].length + ' 项达标\n');
  });
  if (fails.length) {
    console.log('不达标 ' + fails.length + ' 项：');
    fails.forEach(function (r) {
      console.log('  · ' + r.theme + ' · ' + r.name + ' → ' +
        (r.ratio === null ? '变量缺失' : r.ratio.toFixed(2) + ':1 < ' + r.min));
    });
  } else {
    console.log('全部达标（' + rows.length + ' 组配对 · ' + Object.keys(THEMES).length + ' 套主题）');
  }
}

process.exit(fails.length ? 1 : 0);
