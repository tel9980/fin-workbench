#!/usr/bin/env node
/* 财务工作台 · 覆盖率的「映射层」（v100.3 P0-2）
 *
 * 为什么单独抽一个文件：覆盖率要在两处用 ——
 *   · `tools/cov-app.js`：自己造一条「导览」路线跑（快，本地随手看）；
 *   · `tools/e2e.js`：跑完 1000 多项真流程后顺手收一份（准，CI 里用这个）。
 * 两处都得做同一件麻烦事：把 V8 的函数偏移映射回 `src/app/*.js` 的某个文件。
 * 抽出来只有一处实现，不会两边算出不一样的数。
 *
 * 为什么能映射而不需要 sourcemap：`tools/src-join.js` 是**纯拼接**（不加分隔符），
 * 拼接体的字符偏移按各文件 `text.length` 累加即可切分；V8 的偏移也是 UTF-16 码元，一致。
 * 唯一的坑是构建把 core 与 app 拼进**同一个** `<script>`，前面还有别的东西，
 * 所以要先用「首 120 字 + 尾 120 字」把 app 在脚本里的起点 `base` 找出来再减。
 */
'use strict';

const join = require('./src-join');

const HEAD = 120, TAIL = 120;

/* 把 src/<dir> 的拼接体切回文件：[{file, start, end}]（end 不含） */
function rangesOf(parts) {
  let at = 0;
  return parts.map((p) => {
    const start = at;
    at += p.text.length;
    return { file: p.file, start, end: at };
  });
}

function fileOf(rs, off) {
  for (const r of rs) if (off >= r.start && off < r.end) return r.file;
  return '(外部)';
}

/* 取 app 拼接体与切片；找不到 src/app/ 返回 null */
function loadApp() {
  const parts = join.parts('app');
  if (!parts) return null;
  const src = parts.map((p) => p.text).join('');
  return { src, parts, ranges: rangesOf(parts) };
}

/* 从 CDP 的 takePreciseCoverage 结果里找出装着 app 代码的那段脚本 */
async function findTarget(cdp, result, appSrc) {
  const head = appSrc.slice(0, HEAD), tail = appSrc.slice(-TAIL);
  for (const sc of result) {
    let src = '';
    try {
      src = (await cdp.send('Debugger.getScriptSource', { scriptId: sc.scriptId })).scriptSource;
    } catch (e) { continue; }
    const at = src.indexOf(head);
    if (at < 0) continue;
    if (src.indexOf(tail, at) < 0) continue;
    return { target: sc, base: at };
  }
  return null;
}

/* 把一段脚本的函数命中数，按文件汇总成行 */
function rowsFrom(target, base, tmp, appSrc) {
  const stat = new Map();
  tmp.ranges.forEach((r) => stat.set(r.file, { fn: 0, hit: 0, lines: new Set(), linesHit: new Set() }));
  const lineOf = (off0) => {
    const off = Math.max(0, off0);
    let n = 1;
    for (let i = 0; i < off && i < appSrc.length; i++) if (appSrc.charCodeAt(i) === 10) n++;
    return n;
  };
  let totalFn = 0, totalHit = 0;
  for (const fn of target.functions) {
    const start = (fn.ranges && fn.ranges[0] ? fn.ranges[0].startOffset : 0) - base;
    const f = fileOf(tmp.ranges, start);
    const st = stat.get(f);
    if (!st) continue;
    totalFn++; st.fn++;
    const hit = fn.ranges.some((r) => r.count > 0);
    if (hit) { totalHit++; st.hit++; }
    st.lines.add(lineOf(start));
    if (hit) st.linesHit.add(lineOf(start));
  }
  const all = [...stat.entries()].map(([file, v]) => ({
    file, fn: v.fn, hit: v.hit,
    cover: v.fn ? v.hit / v.fn : 0,
    lineCover: v.lines.size ? v.linesHit.size / v.lines.size : 0,
    missLines: [...v.lines].filter((l) => !v.linesHit.has(l)).slice(0, 8)
  })).sort((a, b) => a.cover - b.cover || a.file.localeCompare(b.file));
  return {
    overall: totalFn ? totalHit / totalFn : 0,
    totalFn, totalHit,
    files: all.filter((r) => r.fn > 0),
    dead: all.filter((r) => r.fn === 0).map((d) => d.file)
  };
}

/* 开始计时（在 page.goto 之前调；Debugger.enable 是 getScriptSource 的前置条件） */
async function start(cdp) {
  await cdp.send('Debugger.enable');
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
}

/* 收数：返回 {overall,totalFn,totalHit,files,dead}；找不到脚本返回 null */
async function collect(cdp, appSrc) {
  const { result } = await cdp.send('Profiler.takePreciseCoverage');
  try { await cdp.send('Profiler.stopPreciseCoverage'); } catch (e) { }
  const tmp = { ranges: rangesOf(join.parts('app') || []) };
  const found = await findTarget(cdp, result, appSrc);
  if (!found) return null;
  return rowsFrom(found.target, found.base, tmp, appSrc);
}

module.exports = { loadApp, rangesOf, fileOf, findTarget, rowsFrom, start, collect };
