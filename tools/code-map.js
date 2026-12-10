#!/usr/bin/env node
/* 财务工作台 · 代码地图（15k 行里找东西，别再靠翻）
 *
 * 用法：
 *   node tools/code-map.js            重新生成 docs/代码地图.md
 *   node tools/code-map.js --check    校验文档与源码一致（不一致就红，防过期）
 *
 * 为什么不做「把 core.js / app.js 拆成几十个模块」：
 *   这个系统是**单文件离线**交付的（一个 html 双击就能用），源码是拼进去的两段 IIFE，
 *   里面几十个函数共享同一个闭包里的 db / MONTHS / 索引缓存。拆成模块要么上打包器
 *   （引入构建依赖、丢掉「源码即产物」的可读性），要么把闭包状态搬出去（等于重写）。
 *   收益是「编辑时少滚几屏」，代价是整套测试工具（unit/coverage/e2e 直接 eval src/core.js）
 *   都要跟着改。所以这里选了更划算的那条：**源码不动，索引自动生成**。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', '代码地图.md');
const JOIN = require('./src-join');
const FILES = [
  ['core', '数据层（core）', '账本、口径、报表、校验 —— 不碰 DOM'],
  ['app', '界面层（app）', '渲染、事件、弹窗 —— 只调 core 暴露的 FB.*']
];

/* 抓「两个空格缩进」的函数声明：这是两个文件里函数定义的统一写法。
   一行说明取函数体第一行注释（`// xxx` 或 `/* xxx *​/`），没有就留空。 */
const FN_RE = /^  function ([A-Za-z_$][\w$]*)\s*\(/;

/* 每个章节文件单独扫，报出来的是「哪个文件第几行」—— 比整段的行号好找。 */
function scan(name) {
  const parts = JOIN.parts(name);
  const out = [];
  let total = 0;
  parts.forEach(function (p) { total += p.text.split('\n').length - 1; scanOne(p, out); });
  return { total: total, fns: out, files: parts.length };
}

function scanOne(part, out) {
  const lines = part.text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = FN_RE.exec(lines[i]);
    if (!m) continue;
    /* 说明优先取**函数上方**的注释（写代码的习惯是把「这个函数干嘛」写在声明上面），
       上面没有再看函数体第一行。两种都没有就留空，不硬编。 */
    const clean = (t) => t.replace(/^\/\/\s*/, '').replace(/^\/\*+\s*/, '').replace(/\*\/\s*$/, '').trim();
    let note = '';
    for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
      const t = lines[j].trim();
      if (!t) { if (note) break; else continue; }
      if (t.indexOf('//') === 0) { note = clean(t); break; }
      if (t.indexOf('/*') === 0) { note = clean(t); break; }
      if (t.indexOf('*') === 0 && t.indexOf('*/') !== 0) { note = clean(t); continue; }
      break;
    }
    if (!note) {
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
        const t = lines[j].trim();
        if (!t) continue;
        if (t.indexOf('//') === 0 || t.indexOf('/*') === 0) note = clean(t);
        break;
      }
    }
    /* 分隔线注释（`---------- 工具 ----------`）不是说明，丢掉 */
    if (/^[-=_*\s]+$/.test(note) || /^[-=_]{3,}/.test(note)) note = '';
    out.push({ file: part.file, line: i + 1, name: m[1], note: note.slice(0, 60) });
  }
}

function render() {
  const md = [];
  md.push('# 代码地图');
  md.push('');
  md.push('> 这份文件由 `node tools/code-map.js` 生成，**不要手改**。');
  md.push('> 想知道某个函数在哪、大概干什么，在这里搜函数名即可；行号对应生成时的源码。');
  md.push('');
  md.push('## 怎么读');
  md.push('');
  md.push('- `src/core.js` 是数据层：所有口径（应收应付余额、含税拆分、勾稽、报表）都在这里，不碰 DOM。');
  md.push('- `src/app.js` 是界面层：只调 `FB.*`，不自己算钱。');
  md.push('- 改口径 → 找 core；改显示/交互 → 找 app。两边都改时，先改 core 再改 app。');
  md.push('- 加函数前先在这里搜一遍名字，别撞名（历史上撞过一次，40 处调用拿到空串）。');
  md.push('');

  FILES.forEach(function (f) {
    const info = scan(f[0]);
    md.push('## ' + f[1] + ' — `src/' + f[0] + '/`');
    md.push('');
    md.push(f[2] + '。共 ' + info.files + ' 个章节文件、' + info.total + ' 行、' + info.fns.length + ' 个函数。');
    md.push('');
    md.push('| 位置 | 函数 | 说明 |');
    md.push('| --- | --- | --- |');
    info.fns.forEach(function (x) {
      md.push('| `' + x.file + ':' + x.line + '` | `' + x.name + '` | ' + (x.note || '') + ' |');
    });
    md.push('');
  });
  return md.join('\n');
}

const text = render();
if (process.argv.includes('--check')) {
  let old = '';
  try { old = fs.readFileSync(OUT, 'utf8'); } catch (e) { }
  if (!old) {
    console.log('✗ 还没有 docs/代码地图.md（跑一次 node tools/code-map.js）');
    process.exit(1);
  }
  if (old !== text) {
    console.log('✗ 代码地图过期了：源码动过，重跑 node tools/code-map.js 再提交');
    process.exit(1);
  }
  console.log('  ✓ 代码地图与源码一致');
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text);
  console.log('已写入 ' + path.relative(ROOT, OUT) + '（' + text.length + ' 字符）');
}
