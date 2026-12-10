#!/usr/bin/env node
/* 财务工作台 · 发布说明（Release notes）自动生成
 *
 * 用法：
 *   node tools/release-notes.js              输出到 stdout（CI 里重定向成文件）
 *   node tools/release-notes.js --out dist/RELEASE-NOTES.md
 *   node tools/release-notes.js --since v94.0.0   指定起点（默认：上一个 tag）
 *
 * 为什么要有它：Release 页上「generate_release_notes」只会甩一串 commit 标题，
 * 拿到 exe 的人想看的是「这个版本能干什么、怎么用、跟上一版差在哪」。
 * 这里把「怎么用」写死在模板里，只把「变了什么」交给 git。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outPath = outIdx >= 0 ? args[outIdx + 1] : '';
const sinceIdx = args.indexOf('--since');
const sinceArg = sinceIdx >= 0 ? args[sinceIdx + 1] : '';

function git(argv) {
  try {
    return execFileSync('git', argv, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (e) { return ''; }
}

function version() {
  const src = require('./src-join').core();
  const m = /var VERSION = (\d+)/.exec(src);
  return m ? m[1] : '?';
}

function lastTag() {
  if (sinceArg) return sinceArg;
  /* 打 tag 的那次构建里 HEAD 正好就是这个 tag，
     `describe --abbrev=0` 会返回它自己 → 区间 v95.0.0..HEAD 是空的，
     发布说明就会变成「没有取到提交记录」。所以先看 HEAD 是不是正好被打了 tag，
     是的话退一格问「上一个 tag 是谁」。 */
  if (git(['describe', '--tags', '--exact-match'])) {
    return git(['describe', '--tags', '--abbrev=0', 'HEAD^']) || '';
  }
  return git(['describe', '--tags', '--abbrev=0']) || '';
}

function commits(since) {
  const range = since ? since + '..HEAD' : '-40';
  const fmt = '--pretty=format:%h%x09%ad%x09%s';
  const argv = since ? ['log', range, fmt, '--date=short'] : ['log', fmt, '--date=short', '-40'];
  return git(argv).split('\n').filter(Boolean).map(function (line) {
    const parts = line.split('\t');
    return { hash: parts[0] || '', date: parts[1] || '', subject: parts[2] || '' };
  });
}

/* 提交标题的惯例是「vNN 主题：细节」。把同版本号的合并成一组，
   没有版本号前缀的（修个错别字之类）落到「其它」里。 */
function group(list) {
  const map = new Map();
  list.forEach(function (c) {
    const m = /^(v\d+(?:\.\d+)?)\s*(.*)$/.exec(c.subject);
    const key = m ? m[1] : '其它';
    const text = m ? m[2] : c.subject;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ text: text, hash: c.hash, date: c.date });
  });
  return map;
}

function render() {
  const V = version();
  const since = lastTag();
  const list = commits(since);
  const groups = group(list);

  const out = [];
  out.push('# 财务工作台 v' + V);
  out.push('');
  out.push('记账、对账、出报表 —— 单文件、离线、不需要装 Node，也不需要数据库。');
  out.push('');
  out.push('## 怎么用（挑一种）');
  out.push('');
  out.push('- **Windows 免安装**：下载 `fin-workbench_v' + V + '_windows_x64.exe`，双击运行。');
  out.push('  会弹一个黑窗口并自动打开浏览器；账套存在浏览器里。**别关黑窗口**，用完先关网页再关窗口。');
  out.push('- **单文件网页**：下载 `fin-workbench_v' + V + '.html`，用浏览器打开。');
  out.push('  注意 `file://` 下各浏览器对本地存储的处理不一样，长期用建议走 exe 或线上站点。');
  out.push('- **容器**：`docker run -d -p 8080:80 ghcr.io/tel9980/fin-workbench:v' + V + '`，浏览器开 http://localhost:8080/');
  out.push('- **线上**：https://cw.1211.cc.cd/');
  out.push('');
  out.push('三种方式的账套**不共享**（各存各的浏览器/各存各的机器），换方式请用「数据 → 备份」导出再导入。');
  out.push('');
  out.push('## 这一版变了什么');
  out.push('');
  if (!list.length) {
    out.push('（没有取到提交记录：要么这个 tag 就是仓库的第一个提交，要么 CI 里 checkout 少了 `fetch-depth: 0`）');
  } else {
    const order = Array.from(groups.keys()).sort(function (a, b) {
      if (a === '其它') return 1;
      if (b === '其它') return -1;
      const na = parseFloat(a.slice(1)), nb = parseFloat(b.slice(1));
      return nb - na;
    });
    order.forEach(function (k) {
      const items = groups.get(k);
      out.push('### ' + (k === '其它' ? '其它' : k + ' 系列'));
      out.push('');
      items.forEach(function (it) {
        out.push('- ' + (it.text || '（无标题）') + '  `' + it.hash + '`');
      });
      out.push('');
    });
  }
  out.push('## 升级提醒');
  out.push('');
  out.push('- 升级不会动你的账套：数据在浏览器本地存储里，换 exe 只换程序。');
  out.push('- 大版本升级前建议在页面里「数据 → 备份」导出一份 JSON，并留一份自动快照。');
  out.push('- 从 v90 之前升上来：应收/应付的余额口径有调整，先在「数据体检」里看一遍有没有红项。');
  out.push('');
  return out.join('\n');
}

const text = render();
if (outPath) {
  fs.mkdirSync(path.dirname(path.resolve(ROOT, outPath)), { recursive: true });
  fs.writeFileSync(path.resolve(ROOT, outPath), text);
  console.log('已写入 ' + outPath + '（' + text.length + ' 字符）');
} else {
  process.stdout.write(text);
}
