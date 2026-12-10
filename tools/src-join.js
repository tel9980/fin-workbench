/* 财务工作台 · 源码拼接（core / app 由章节文件在内存里拼回一整段）
 *
 * 为什么不直接把 src/core.js 留着：15k 行一个文件，改报表口径要滚半天。
 * 现在源码按「章节注释」切成 src/core/*.js、src/app/*.js（每段 300~1200 行），
 * 构建/测试时按文件名顺序拼回来 —— **拼出来的字符串与原文件逐字节相同**，
 * 所以行号、断点、覆盖统计全都不变，运行时零影响。
 *
 * 用法：
 *   const src = require('./tools/src-join');
 *   src.core()            → 数据层整段源码（就是原来的 src/core.js）
 *   src.app()             → 界面层整段源码
 *   src.parts('core')     → [{ file, text }]  按顺序，给「行号 → 文件」映射用
 *
 * 兼容：如果哪天把 src/core.js 单体文件放回来了（没切片），也照常能读。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');

function parts(name) {
  const dir = path.join(SRC, name);
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter(function (f) { return /\.js$/.test(f); }).sort();
  if (!files.length) return null;
  return files.map(function (f) {
    return { file: name + '/' + f, text: fs.readFileSync(path.join(dir, f), 'utf8') };
  });
}

function whole(name) {
  const p = parts(name);
  if (p) return p.map((x) => x.text).join('');
  const single = path.join(SRC, name + '.js');
  if (fs.existsSync(single)) return fs.readFileSync(single, 'utf8');
  throw new Error('找不到 src/' + name + '/ 或 src/' + name + '.js');
}

module.exports = {
  core: function () { return whole('core'); },
  app: function () { return whole('app'); },
  parts: parts
};
