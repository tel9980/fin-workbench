#!/usr/bin/env node
/* 死代码体检（v16）
 *
 * 单文件应用没有打包器做 tree-shaking，删功能留下的函数会一直躺在 src 里。
 * 这个脚本只做一件事：把 src/core.js 里定义的函数，数一遍它在 core / app / tools 里
 * 被引用了多少次，把「除了定义处一次都没被引用」的列出来。
 *
 * 用法：
 *   node tools/lint-dead.js            # 只报告，不失败（默认）
 *   node tools/lint-dead.js --strict   # 有死代码就 exit 1（给 CI 用）
 *   node tools/lint-dead.js --json     # 机器可读
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'src/core.js');
const APP = path.join(ROOT, 'src/app.js');

const core = fs.readFileSync(CORE, 'utf8');
const app = fs.readFileSync(APP, 'utf8');
const both = core + '\n' + app;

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

const json = process.argv.includes('--json');
const strict = process.argv.includes('--strict');

if (json) {
  console.log(JSON.stringify({ defined: rows.length, dead: dead, coreOnly: coreOnly }, null, 2));
} else {
  console.log('函数定义 ' + rows.length + ' 个（src/core.js）');
  console.log('死代码 ' + dead.length + ' 个' + (dead.length ? '：' : ' ✔'));
  dead.forEach(function (r) { console.log('  ✖ ' + r.name + '（src/core.js:' + r.line + '）'); });
  console.log('只在 core 内部/导出被引用、app 未调用 ' + coreOnly.length + ' 个（供人工判断，不一定是问题）：');
  coreOnly.slice(0, 40).forEach(function (r) { console.log('  · ' + r.name + '（src/core.js:' + r.line + '，引用 ' + r.total + ' 次）'); });
  if (coreOnly.length > 40) console.log('  … 还有 ' + (coreOnly.length - 40) + ' 个');
}

if (strict && dead.length) process.exit(1);
