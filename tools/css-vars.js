// CSS 变量化：解析声明 → 值映射替换（dry-run / apply）
// 用法：node tools/css-vars.js [--apply] [--json]
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'src', 'css.css');
const apply = process.argv.includes('--apply');
const asJson = process.argv.includes('--json');

// 值 → 变量名（属性无关）
const VALUE_MAP = {
  '#177048': 'var(--brand-text)',
  '#2ea974': 'var(--green-400)',
  '#1f8a5e': 'var(--green-500)',
  '#17694b': 'var(--green-600)',
  '#0f3f2e': 'var(--green-700)',
  '#0b3023': 'var(--green-800)',
  '#08251b': 'var(--green-900)',
  '#5cc294': 'var(--green-300)',
  '#e6f4ec': 'var(--green-100)',
  '#f2f9f5': 'var(--green-050)',
  '#e8912f': 'var(--amber)',
  '#fdf2e3': 'var(--amber-100)',
  '#7b6cf0': 'var(--purple)',
  '#efedfd': 'var(--purple-100)',
  '#3d8fd1': 'var(--blue)',
  '#e8f2fa': 'var(--blue-100)',
  '#d9534f': 'var(--red)',
  '#fceaea': 'var(--red-100)',
  '#14211c': 'var(--ink)',
  '#465a52': 'var(--ink-2)',
  '#5f726a': 'var(--ink-3)',
  '#e4ece8': 'var(--line)',
  '#eef3f0': 'var(--line-2)',
  '#f4f7f5': 'var(--bg)',
  '#f7faf8': 'var(--surface-2)',
  '#fcfdfc': 'var(--card-2)',
  '#cbe8d8': 'var(--line-green)'
};
// #fff / #ffffff 按属性判断
const ON_DARK_PROPS = /^color$|^fill$|^stroke$|^text-shadow$/;
const CARD_PROPS = /^background|^border|^box-shadow$|^outline$/;

const raw = fs.readFileSync(FILE, 'utf8');
const lines = raw.split('\n');

// 标记每行是否位于暗色媒体查询块内
const darkRanges = (() => {
  let depth = 0, start = -1; const out = [];
  lines.forEach((l, i) => {
    if (/@media\s*\(?\s*prefers-color-scheme\s*:\s*dark/.test(l) && depth === 0) start = i;
    depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length;
    if (start >= 0 && depth === 0) { out.push([start, i]); start = -1; }
  });
  if (start >= 0) out.push([start, lines.length - 1]);
  return out;
})();
const inDark = (i) => darkRanges.some(([a, b]) => i >= a && i <= b);

const hits = {};
const misses = {};
let changed = 0;
const out = lines.map((line, i) => {
  if (!line.includes('#')) return line;
  if (inDark(i)) return line;                       // 暗色区留给主题骨架
  if (/^\s*--[\w-]+\s*:/.test(line)) return line;   // 变量定义本身
  let n = line;
  n = n.replace(/#[0-9a-fA-F]{3,8}\b/g, (full, off) => {
    const v = full.toLowerCase();
    // 属性名：本行冒号前的最后一段
    const propMatch = n.slice(0, off).match(/([a-zA-Z-]+)\s*:\s*[^;{}]*$/);
    const prop = propMatch ? propMatch[1].toLowerCase() : '';
    if (v === '#fff' || v === '#ffffff') {
      if (ON_DARK_PROPS.test(prop)) { hits['#fff·on-dark'] = (hits['#fff·on-dark'] || 0) + 1; return 'var(--on-dark)'; }
      if (CARD_PROPS.test(prop)) { hits['#fff·card'] = (hits['#fff·card'] || 0) + 1; return 'var(--card)'; }
      misses['#fff·' + (prop || 'unknown')] = (misses['#fff·' + (prop || 'unknown')] || 0) + 1;
      return full;
    }
    const to = VALUE_MAP[v];
    if (to) { hits[to] = (hits[to] || 0) + 1; return to; }
    misses[v] = (misses[v] || 0) + 1;
    return full;
  });
  if (n !== line) changed++;
  return n;
});

// rgba 主色族变量化（浅色区）
let rgbaChanged = 0;
const out2 = out.map((line, i) => {
  if (inDark(i)) return line;
  let n = line;
  n = n.replace(/rgba\(\s*46\s*,\s*169\s*,\s*116\s*,\s*([\d.]+)\s*\)/g, (m, a) => { rgbaChanged++; return `rgba(var(--brand-rgb),${a})`; });
  n = n.replace(/rgba\(\s*92\s*,\s*194\s*,\s*148\s*,\s*([\d.]+)\s*\)/g, (m, a) => { rgbaChanged++; return `rgba(var(--green-300-rgb),${a})`; });
  if (n !== line && n === out[i]) rgbaChanged--;
  return n;
});

const summary = {
  mode: apply ? 'apply' : 'dry-run',
  linesChanged: changed,
  rgbaReplaced: rgbaChanged,
  hits, missesCount: Object.values(misses).reduce((a, b) => a + b, 0),
  misses: Object.entries(misses).sort((a, b) => b[1] - a[1]).slice(0, 20)
};
if (asJson) { console.log(JSON.stringify(summary, null, 2)); }
else {
  console.log((apply ? ' APPLY ' : ' DRY-RUN ') + ' css-vars');
  console.log('改动行数:', changed, ' rgba 替换:', rgbaChanged);
  console.log('\n命中：');
  Object.entries(hits).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log('  ', String(v).padStart(3), k));
  console.log('\n未映射（前 20）：');
  summary.misses.forEach(([k, v]) => console.log('  ', String(v).padStart(3), k));
}
if (apply) fs.writeFileSync(FILE, out2.join('\n'), 'utf8');
