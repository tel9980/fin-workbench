#!/usr/bin/env node
/* 打包分发：把单文件产物变成「镜像」和「免安装 exe」。
 *
 *   node tools/pack.js                # 全部：单文件 html + 镜像上下文 + exe（有 go 才编）
 *   node tools/pack.js --no-build     # 不重新构建 html（CI 已经构建过）
 *   node tools/pack.js --skip-exe     # 只准备镜像上下文
 *
 * 产物：
 *   dist/财务系统_v94.html            单文件网页版（双击就能用，只是存储不如 http 稳）
 *   dist/财务工作台_v94_windows_x64.exe   免安装版（双击即用）
 *   packaging/docker/index.html       镜像构建上下文（Dockerfile 复制它）
 *
 * 为什么要 dist 目录：以前产物散在根目录，打包脚本、CI、发布三处各拼各的路径，
 * 一改文件名就有地方漏。现在所有要发出去的东西只出 dist/。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const args = process.argv.slice(2);
const has = (n) => args.includes('--' + n);

function coreVersion() {
  const src = fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8');
  const m = src.match(/var\s+VERSION\s*=\s*(\d+)/);
  if (!m) throw new Error('src/core.js 里没找到 var VERSION');
  return +m[1];
}

function mb(p) {
  return (fs.statSync(p).size / 1024 / 1024).toFixed(2) + ' MB';
}

function haveGo() {
  try {
    execFileSync('go', ['version'], { stdio: 'ignore' });
    return true;
  } catch (e) {
    return false;
  }
}

const V = coreVersion();
const say = (s) => console.log('  ' + s);

function main() {
  console.log('\n打包分发 v' + V);
  fs.mkdirSync(DIST, { recursive: true });

  // 1) 单文件 html
  const html = path.join(ROOT, '财务系统.html');
  if (!has('no-build')) {
    execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { cwd: ROOT, stdio: 'inherit' });
  }
  if (!fs.existsSync(html)) throw new Error('没有 财务系统.html —— 先 node build.js');
  const distHtml = path.join(DIST, '财务系统_v' + V + '.html');
  fs.copyFileSync(html, distHtml);
  say('网页版   dist/' + path.basename(distHtml) + '  ' + mb(distHtml));

  // 2) 镜像上下文（Dockerfile 就在同目录，COPY index.html）
  const dctx = path.join(ROOT, 'packaging/docker');
  fs.copyFileSync(html, path.join(dctx, 'index.html'));
  fs.copyFileSync(html, path.join(ROOT, 'packaging/exe/index.html'));
  say('镜像上下文 packaging/docker/index.html');
  say('exe 内嵌页 packaging/exe/index.html');

  // 3) 免安装 exe（Windows x64；本机没 go 就跳过并说清楚）
  if (has('skip-exe')) {
    console.log('\n（--skip-exe：跳过 exe）\n');
    return;
  }
  if (!haveGo()) {
    console.log('\n[!] 本机没有 go，跳过 exe。');
    console.log('    CI 里由 actions/setup-go 提供；本地想编就先装 Go 1.21+。');
    console.log('    装好后同一条命令即可：npm run pack\n');
    return;
  }

  const exeDir = path.join(ROOT, 'packaging/exe');
  // 版本号塞进 Go 源码，省得两处手改对不上
  fs.writeFileSync(
    path.join(exeDir, 'version.go'),
    'package main\n\n// 由 tools/pack.js 生成，请勿手改（每次打包会按 src/core.js VERSION 重写）\nconst buildVersion = "' + V + '"\n'
  );

  const outExe = path.join(DIST, '财务工作台_v' + V + '_windows_x64.exe');
  execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', outExe, '.'], {
    cwd: exeDir,
    stdio: 'inherit',
    env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' }
  });
  say('免安装  dist/' + path.basename(outExe) + '  ' + mb(outExe));

  // ASCII 别名：GitHub Release 上传时会把非 ASCII 文件名吃掉（财务系统_v94.html → _v94.html），
  // 所以对外发布一律用这套英文名，中文名只留本地看着舒服。
  const asciiHtml = path.join(DIST, 'fin-workbench_v' + V + '.html');
  const asciiExe = path.join(DIST, 'fin-workbench_v' + V + '_windows_x64.exe');
  fs.copyFileSync(distHtml, asciiHtml);
  fs.copyFileSync(outExe, asciiExe);
  say('发布用  dist/' + path.basename(asciiExe) + ' + ' + path.basename(asciiHtml));

  // 顺手编一个本机平台的，方便本地验证（不发出去）
  const local = path.join(DIST, '.launcher-local');
  execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', local, '.'], {
    cwd: exeDir,
    stdio: 'inherit',
    env: { ...process.env, CGO_ENABLED: '0' }
  });
  say('自测用  dist/.launcher-local（本机可跑，不发布）');
  console.log('');
}

try {
  main();
} catch (e) {
  console.error('\n[×] 打包失败：' + (e && e.message ? e.message : e) + '\n');
  process.exit(1);
}
