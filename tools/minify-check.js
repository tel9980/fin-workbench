#!/usr/bin/env node
/* 快车道用：压缩 + 体积预算 + 压缩版冒烟（约 8 秒）
 *
 * 完整的「压缩版行为一致性」（真浏览器 97 个动作）在 `node tools/minify.js --check`，
 * 跑一次 70 秒左右，放在 CI 的 package 工作流里，不进 `npm test` 的快车道。
 */
'use strict';
const cp = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const runner = (args) => cp.spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status;

if (!fs.existsSync(path.join(ROOT, '财务系统.html'))) {
  console.log('✗ 产物不存在，先 node build.js');
  process.exit(1);
}
if (runner(['tools/minify.js']) !== 0) { console.log('✗ 压缩失败或体积超预算'); process.exit(1); }
const minHtml = path.join(ROOT, 'dist', '财务系统.min.html');
if (runner(['tools/smoke-dom.js', minHtml]) !== 0) { console.log('✗ 压缩版冒烟不过'); process.exit(1); }
console.log('  ✓ 压缩版可用');
