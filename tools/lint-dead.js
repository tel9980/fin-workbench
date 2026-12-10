#!/usr/bin/env node
/* 死代码体检（v16，v95 扩了三条规则）
 *
 * 单文件应用没有打包器做 tree-shaking，删功能留下的函数会一直躺在 src 里。
 * 这个脚本做四件事：
 *   ① 函数级：core.js 里定义的 function，数它在 core / app 里被引用几次，
 *      「除了定义处一次都没被引用」的就是死代码；
 *   ② 导出口径：core.js 末尾 `return { ... }` 里的键，app.js 一处没用的
 *      —— 这些是「导出即弃」的 API，函数级规则抓不到（历史上漏过 4 个）；
 *   ③ 撞名：同一个文件里顶层出现两个同名 function 声明。后者覆盖前者，
 *      调用方静默拿到错误实现（真出过事：partyOf 撞名，40 处调用拿到空串）；
 *   ④ --strict 时有任何一条就 exit 1（给 CI 用）。
 *
 * 用法：
 *   node tools/lint-dead.js            # 只报告，不失败（默认）
 *   node tools/lint-dead.js --strict   # 有问题就 exit 1（给 CI 用）
 *   node tools/lint-dead.js --json     # 机器可读
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
/* v95 P2-1：源码已按章节切成 src/core/*.js、src/app/*.js，这里拼回整段再体检 */
const join = require('./src-join');
const core = join.core();
const app = join.app();
const both = core + '\n' + app;

// 测试脚本也算「有人用」：unit/e2e 会直接调 core 的导出做种子和断言。
// 不把它们算进去，generateMonth / seedInto 这类测试专用入口会被误报成「导出即弃」。
const toolsSrc = fs.readdirSync(path.join(ROOT, 'tools'))
  .filter(function (f) { return /\.js$/.test(f); })
  .map(function (f) { return fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8'); })
  .join('\n');

// 1) 收集 core.js 里的函数定义（含 FB 导出对象里赋值的匿名函数不算）
const defs = [];
const reDef = /^[ \t]*function[ \t]+([A-Za-z_$][\w$]*)[ \t]*\(/gm;
let m;
while ((m = reDef.exec(core))) defs.push({ name: m[1], at: core.slice(0, m.index).split('\n').length });

// 2) 数引用：整词匹配，扣掉定义处那一次
function countRefs(name, src) {
  const re = new RegExp('\\b' + name.replace(/\$/g, '\\$') + '\\b', 'g');
  const hit = src.match(re);
  return hit ? hit.length : 0;
}

const rows = defs.map(function (d) {
  const inCore = countRefs(d.name, core) - 1;   // 减掉定义本身
  const inApp = countRefs(d.name, app);
  return { name: d.name, line: d.at, inCore: inCore, inApp: inApp, total: inCore + inApp };
});

// 3) 分类
const dead = rows.filter(function (r) { return r.total <= 0; });
// 只在 core 内部用（多半是导出给 app 用但 app 还没接，或历史遗留）
const coreOnly = rows.filter(function (r) { return r.total > 0 && r.inApp === 0; });

// ② 导出口径：末尾那个 return { ... } 里「值直接写成 function」的键（匿名导出），
//    app 和测试脚本一处都没调 → 导出即弃。这类最容易烂在角落里：
//    函数级规则（①）只认 `function NAME(` 写法，抓不到它（历史上漏过 4 个）。
//    具名导出（`x: x`）不算 —— 那是正常 API 面，app 用不用不该卡 CI。
function exportEntries(src) {
  const i = src.lastIndexOf('\n  return {');
  if (i < 0) return [];
  let depth = 0, j = src.indexOf('{', i);
  const start = j;
  for (; j < src.length; j++) {
    const c = src[j];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) break; }
  }
  const body = src.slice(start + 1, j);
  const out = [];
  const re = /(?:^|[,{\s])([A-Za-z_$][\w$]*)\s*:\s*(function\b|get\s+\w+|[A-Za-z_$][\w$]*)/g;
  let m2;
  while ((m2 = re.exec(body))) out.push({ name: m2[1], kind: /^function/.test(m2[2]) ? 'inline' : 'named' });
  const seen = {};
  return out.filter(function (e) { if (seen[e.name]) return false; seen[e.name] = 1; return true; });
}
const exportsAll = exportEntries(core);
const exportsUnused = exportsAll
  .filter(function (e) { return e.kind === 'inline'; })
  .filter(function (e) { return countRefs(e.name, app) === 0 && countRefs(e.name, toolsSrc) === 0; });

// ③ 撞名：同一个作用域里两个同名 function —— 后者覆盖前者，调用方静默拿到错的。
// 要判断「同一个作用域」就得知道每个声明处的花括号深度，所以先把注释和字符串
// 抹成空白（保持长度不变，位置才对得上），再数 {} 深度。抹错了最多漏报，不会误报。
function blankOut(src) {
  const out = src.split('');
  let i = 0;
  const n = src.length;
  let prevSignificant = '';
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') {                       // 行注释
      while (i < n && src[i] !== '\n') { out[i] = ' '; i++; }
      continue;
    }
    if (c === '/' && d === '*') {                       // 块注释
      out[i] = out[i + 1] = ' ';
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] !== '\n') out[i] = ' '; i++; }
      if (i < n) { out[i] = ' '; out[i + 1] = ' '; i += 2; }
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {          // 字符串 / 模板串（不处理 ${} 嵌套，够用）
      const q = c;
      out[i] = ' ';
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') { out[i] = ' '; i++; if (i < n) { if (src[i] !== '\n') out[i] = ' '; i++; } continue; }
        if (src[i] !== '\n') out[i] = ' ';
        i++;
      }
      if (i < n) { out[i] = ' '; i++; }
      prevSignificant = q;
      continue;
    }
    if (c === '/' && !/[\w$)\]]/.test(prevSignificant)) {   // 正则字面量
      out[i] = ' ';
      i++;
      let inClass = false;
      while (i < n) {
        if (src[i] === '\\') { out[i] = ' '; i++; if (i < n) { out[i] = ' '; i++; } continue; }
        if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        else if (src[i] === '/' && !inClass) { out[i] = ' '; i++; break; }
        if (src[i] !== '\n') out[i] = ' ';
        i++;
      }
      prevSignificant = '/';
      continue;
    }
    if (!/\s/.test(c)) prevSignificant = c;
    i++;
  }
  return out.join('');
}
function topLevelDupes(src, file) {
  const blank = blankOut(src);
  // 每个位置「当前最内层那个 { 的下标」= 它的作用域身份证。
  // 两个同名函数只有在同一个作用域里才会互相覆盖；光看缩进/深度会把
  // 不同闭包里的同名小工具（parse / preview / pick …）全报成事故。
  const scopeAt = new Int32Array(blank.length + 1);
  const stack = [];
  for (let i = 0; i < blank.length; i++) {
    scopeAt[i] = stack.length ? stack[stack.length - 1] : -1;
    if (blank[i] === '{') stack.push(i);
    else if (blank[i] === '}') stack.pop();
  }
  const seen = {}, out = [];
  const re = /(^|[\n;{}])([ \t]*)function[ \t]+([A-Za-z_$][\w$]*)[ \t]*\(/g;
  let m3;
  while ((m3 = re.exec(blank))) {
    const name = m3[3];
    const at = m3.index + m3[1].length;
    const line = src.slice(0, at).split('\n').length;
    const key = scopeAt[at] + '|' + name;
    if (seen[key]) out.push({ name: name, first: seen[key], second: line, file: file });
    else seen[key] = line;
  }
  return out;
}
// 只查 core.js：app.js 里同名小函数（parse/preview/draw…）分布在各自闭包里，
// 作用域不同不算事故；core.js 是共享作用域，撞名才是真事（partyOf 那次就是）。
const dupes = topLevelDupes(core, 'src/core/');

const json = process.argv.includes('--json');
const strict = process.argv.includes('--strict');

if (json) {
  console.log(JSON.stringify({
    defined: rows.length, dead: dead, coreOnly: coreOnly,
    exports: exportsAll.length, inlineExports: exportsAll.filter(function (e) { return e.kind === 'inline'; }).length,
    exportsUnused: exportsUnused, dupes: dupes
  }, null, 2));
} else {
  console.log('函数定义 ' + rows.length + ' 个（src/core/）');
  console.log('死代码 ' + dead.length + ' 个' + (dead.length ? '：' : ' ✔'));
  dead.forEach(function (r) { console.log('  ✖ ' + r.name + '（src/core/ 拼接后第 ' + r.line + ' 行）'); });
  console.log('只在 core 内部/导出被引用、app 未调用 ' + coreOnly.length + ' 个（供人工判断，不一定是问题）：');
  coreOnly.slice(0, 40).forEach(function (r) { console.log('  · ' + r.name + '（src/core/ 拼接后第 ' + r.line + ' 行，引用 ' + r.total + ' 次）'); });
  if (coreOnly.length > 40) console.log('  … 还有 ' + (coreOnly.length - 40) + ' 个');
  console.log('');
  const inlineN = exportsAll.filter(function (e) { return e.kind === 'inline'; }).length;
  console.log('core 导出 ' + exportsAll.length + ' 个键（其中匿名函数导出 ' + inlineN + ' 个），导出即弃 ' + exportsUnused.length + ' 个' + (exportsUnused.length ? '：' : ' ✔'));
  exportsUnused.forEach(function (e) { console.log('  ✖ ' + e.name + '（匿名导出且 app/测试都没用，删掉或改成具名）'); });
  console.log('顶层同名 function ' + dupes.length + ' 处' + (dupes.length ? '：' : ' ✔'));
  dupes.forEach(function (d) { console.log('  ✖ ' + d.name + '（' + d.file + ':' + d.first + ' 与 :' + d.second + '，后者会覆盖前者）'); });
}

if (strict && (dead.length || exportsUnused.length || dupes.length)) process.exit(1);
