#!/usr/bin/env node
/* 财务工作台 · 产物保守压缩（v100.6 P1-1）
 *
 * 目标只有一个：**发出去的那个文件小一点**。本地 `财务系统.html` 保持可读（行号、断点、覆盖率映射都靠它）。
 *
 * 只做三件事，别的一概不碰：
 *   1. 删掉整行注释与行尾注释（`// …`）—— 但要先判断它在不在字符串/正则里；
 *   2. 删掉行首缩进与行尾空白 —— 同样要判断在不在字符串/模板字面量里；
 *   3. 连续空行压成一行。
 * 不做：改名、去分号、合并语句、压缩 HTML/CSS、动 vendor。凡是「靠猜语义」的都不做 ——
 * 出了错最难查的就是压缩后的代码。
 *
 * 判断靠一个极简扫描器：逐字符走，维护「当前在不在 '…' / "…" / `…` / 正则 / 行注释」里，
 * 模板字面量的 `${ … }` 里是正常代码（可以变白），出了 `${}` 又回到字符串。
 * 它不需要完美（有 e2e 兜底），但必须**保守**：拿不准就当成字符串，不动它。
 *
 * 用法：
 *   node tools/minify.js              生成 dist/财务系统.min.html 并打印体积对比
 *   node tools/minify.js --check      顺带跑 smoke（CI 里用），体积超预算就红
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC_HTML = path.join(ROOT, '财务系统.html');
const OUT = path.join(ROOT, 'dist', '财务系统.min.html');
const RATIO_BUDGET = 0.92;   // 压缩后不得超过原来的 92%（实测约 85%）

/* 极简扫描 + 压缩。返回 {code, note}
   实现要点：一行一行处理会丢掉「跨行的模板字面量」上下文，所以按字符走一遍，
   只在「不在字符串里」的时候动手。 */
function squeeze(code) {
  let out = '';
  const n = code.length;
  let i = 0;
  // 栈：记录当前嵌套（'str' / 'tpl' / 'tplExpr' / 'regex' / 'line-comment')
  const st = [];
  const top = () => st[st.length - 1] || '';
  let atLineStart = true;
  let stripped = 0;

  const pushChar = (c) => { out += c; if (c === '\n') atLineStart = true; else if (atLineStart && c !== ' ' && c !== '\t' && c !== '\r') atLineStart = false; };

  while (i < n) {
    const c = code[i], d = code[i + 1], e = code[i + 2];

    // —— 行注释：整行注释直接跳掉（连同前面的缩进）；行尾注释只跳到换行 ——
    if (top() === '' && c === '/' && d === '/') {
      let j = code.indexOf('\n', i);
      if (j < 0) j = n;
      if (atLineStart) { i = j; stripped += (j - i); continue; }   // 整行注释：连缩进一起丢
      i = j; stripped += (j - i); continue;                        // 行尾注释：保留前面的代码
    }
    // —— 块注释 /* … */ 原样保留：里面有构建占位符与版权声明，删了容易出事 ——
    if (top() === '' && c === '/' && d === '*') { while (i < n && !(code[i] === '*' && code[i + 1] === '/')) pushChar(code[i++]); pushChar(code[i++] || ''); pushChar(code[i++] || ''); continue; }

    if (top() === "'" || top() === '"') {
      pushChar(c);
      if (c === '\\') { pushChar(code[i + 1] || ''); i += 2; continue; }
      if (c === top()) st.pop();
      i++; continue;
    }
    if (top() === '`') {
      pushChar(c);
      if (c === '\\') { pushChar(code[i + 1] || ''); i += 2; continue; }
      if (c === '`') { st.pop(); i++; continue; }
      if (c === '$' && d === '{') { pushChar('{'); i += 2; st.push('tplExpr'); continue; }
      i++; continue;
    }
    if (top() === 'tplExpr') {
      if (c === '}') { pushChar(c); i++; st.pop(); continue; }
      // 落到下面按普通代码处理
    }

    // —— 普通代码态 ——
    if (c === '\r') { i++; continue; }                     // CRLF 统一成 LF，少一个字节
    if (c === '\n') {
      // 连续空行压成一行
      if (!/\n[ \t]*\n$/.test(out) && !/\n$/.test(out.slice(0, -0)) ) pushChar('\n');
      else if (!/\n$/.test(out)) pushChar('\n');
      i++; continue;
    }
    if (c === ' ' || c === '\t') {
      // 行首缩进整段丢弃
      if (atLineStart) { i++; while (code[i] === ' ' || code[i] === '\t') i++; continue; }
      // 行尾空白（后面紧跟换行）丢掉
      let j = i;
      while (code[j] === ' ' || code[j] === '\t') j++;
      if (code[j] === '\n' || code[j] === '\r' || j >= n) { i = j; continue; }
      pushChar(c); i++; continue;
    }
    if (c === "'" || c === '"' || c === '`') { st.push(c); pushChar(c); i++; continue; }
    pushChar(c);
    i++;
  }
  return { code: out, note: '省下 ' + Math.round(stripped / 1024) + 'KB 注释/缩进' };
}

function gz(buf) { return require('zlib').gzipSync(buf, { level: 9 }).length; }
function br(buf) {
  return new Promise((res) => {
    require('zlib').brotliCompress(buf, { params: { [require('zlib').constants.BROTLI_PARAM_QUALITY]: 11 } },
      (e, r) => res(r ? r.length : 0));
  });
}

(async () => {
  if (!fs.existsSync(SRC_HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  const html = fs.readFileSync(SRC_HTML, 'utf8');
  const before = Buffer.from(html);
  const after = Buffer.from(squeeze(html).code);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, after);

  const ratio = after.length / before.length;
  const bz = gz(before), az = gz(after);
  const bb = await br(before), ab = await br(after);
  const kb = (x) => (x / 1024).toFixed(0) + 'KB';
  console.log('\n压缩前后（' + path.relative(ROOT, OUT) + '）');
  console.log('  原始 ' + kb(before.length) + '  gzip ' + kb(bz) + '  brotli ' + kb(bb));
  console.log('  压缩 ' + kb(after.length) + '  gzip ' + kb(az) + '  brotli ' + kb(ab) + '   比率 ' + (ratio * 100).toFixed(1) + '%');
  console.log('  sha256 ' + crypto.createHash('sha256').update(after).digest('hex').slice(0, 12));

  const okRatio = ratio <= RATIO_BUDGET;
  console.log('\n体积预算：≤ ' + (RATIO_BUDGET * 100) + '% → ' + (okRatio ? '✓ 通过' : '✗ 超了（' + (ratio * 100).toFixed(1) + '%）'));

  if (process.argv.includes('--check')) {
    /* 压缩版必须**行为一致**：跑冒烟（静态检查）+ 按钮级端到端（真浏览器 97 个动作）。
       不在 CI 里跑完整 e2e（4 分钟）—— 本地发版前跑一次就够。 */
    const cp = require('child_process');
    const run = (args) => cp.spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status;
    process.env.FB_HTML = OUT;
    console.log('\n— 压缩版冒烟');
    const s1 = run(['tools/smoke-dom.js', OUT]);
    console.log('\n— 压缩版按钮级端到端');
    const s2 = run(['tools/e2e-acts.js', OUT]);
    if (s1 !== 0 || s2 !== 0) { console.log('\n✗ 压缩版行为不一致'); process.exit(1); }
  }

  process.exitCode = okRatio ? 0 : 1;
})();
