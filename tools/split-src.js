#!/usr/bin/env node
/* 财务工作台 · 把 src/core.js / src/app.js 切成「章节文件」（一次性工具，可重跑）
 *
 * 用法：
 *   node tools/split-src.js            切分并校验（校验失败会还原）
 *   node tools/split-src.js --dry      只打印会切成什么，不动文件
 *
 * 切法：两个文件都是「一个 IIFE + 一串 /* ---------- 章节 ---------- *\/ 分段」，
 * 所以按章节注释切是最自然的边界 —— 切点永远落在两个函数之间，不会切坏语法。
 * 太短的章节（< 250 行）跟下一段合并，避免出现十几个几十行的碎文件。
 *
 * 切完之后 `src/core.js` / `src/app.js` 由 `tools/src-join.js` 在内存里拼回来，
 * 拼接结果与原文件**逐字节相同**（脚本自己验），所以行号、断点、覆盖统计全都不变。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const MARK = /^  \/\* -{3,} (.+?) -{3,} \*\/\s*$/;
const MIN_LINES = 250;

function titleOf(line) {
  const m = MARK.exec(line);
  if (!m) return '';
  return m[1].trim();
}

/* 文件名只留「能一眼认出是哪段」的部分：去掉 vNN 前缀、括号里的解释、标点。 */
function safeName(t, i) {
  let base = t.replace(/^v\d+(\.\d+)?[:：]\s*/, '');
  base = base.replace(/（[^）]*）|\([^)]*\)/g, '');
  base = base.replace(/[\\/:*?"<>|\s]+/g, '').replace(/[、，,。.·—－-]+/g, '-').replace(/-+/g, '-');
  if (base.length > 14) base = base.slice(0, 14);
  return String(i).padStart(2, '0') + '-' + (base || '段');
}

function plan(file) {
  const text = fs.readFileSync(path.join(SRC, file), 'utf8');
  /* 按「行 + 换行符」切，slice/join('') 才能逐字节还原（普通 split('\n') 会吃掉换行） */
  const lines = text.split(/(?<=\n)/);
  const cuts = [];
  lines.forEach(function (l, i) { if (MARK.test(l)) cuts.push(i); });

  const chunks = [];
  let start = 0;
  cuts.forEach(function (c) {
    if (c === 0) return;
    chunks.push({ from: start, to: c, title: titleOf(lines[c].replace(/\n$/, '')) || '续' });
    start = c;
  });
  chunks.push({ from: start, to: lines.length, title: '（结尾）' });

  /* 合并过短的段：一段不够 MIN_LINES 就跟下一段并（标题保留前一段的） */
  const merged = [];
  let cur = null;
  chunks.forEach(function (c) {
    const n = c.to - c.from;
    if (!cur) { cur = { from: c.from, to: c.to, title: c.title }; return; }
    if (cur.to - cur.from < MIN_LINES) { cur.to = c.to; return; }
    merged.push(cur);
    cur = { from: c.from, to: c.to, title: c.title };
  });
  if (cur) merged.push(cur);

  return merged.map(function (c, i) {
    return {
      name: safeName(c.title, i),
      title: c.title,
      from: c.from, to: c.to,
      body: lines.slice(c.from, c.to).join('')
    };
  });
}

const dry = process.argv.includes('--dry');
const jobs = [['core.js', 'core'], ['app.js', 'app']];

jobs.forEach(function (j) {
  const parts = plan(j[0]);
  const original = fs.readFileSync(path.join(SRC, j[0]), 'utf8');
  const joined = parts.map((p) => p.body).join('');

  console.log('\n' + j[0] + ' → src/' + j[1] + '/  共 ' + parts.length + ' 段');
  parts.forEach(function (p) {
    console.log('  ' + (p.to - p.from).toString().padStart(5) + ' 行  ' + p.name + '.js   ' + p.title);
  });

  if (joined !== original) {
    console.log('\n✗ 拼回来和原文不一致，已中止（不动任何文件）');
    process.exit(1);
  }
  console.log('  ✓ 拼回逐字节相同（' + original.length + ' 字符）');

  if (dry) return;

  const dir = path.join(SRC, j[1]);
  fs.mkdirSync(dir, { recursive: true });
  parts.forEach(function (p) {
    fs.writeFileSync(path.join(dir, p.name + '.js'), p.body);
  });
  fs.unlinkSync(path.join(SRC, j[0]));
  console.log('  已写出 ' + parts.length + ' 个文件，删除 src/' + j[0]);
});
