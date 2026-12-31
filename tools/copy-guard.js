#!/usr/bin/env node
/**
 * 文案与代码对齐检查（v100.2）
 * 起因：v100 把侧栏重排成六组、勾稽从 22 项涨到 27 项，教程还停在旧说法 ——
 * 用户一眼看出来「这里没改吗」。这类错没有测试会红，只能专盯。
 *
 * 检查方式：真把数据层跑起来（同 tools/unit.js 的加载法），拿 FB 里的真实计数/名字
 * 去比教程文案里写的数字，而不是在源码里正则猜。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');

/* ---------- 1) 把数据层跑起来 ---------- */
const store = Object.create(null);
const localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
  key: (i) => Object.keys(store)[i],
  get length() { return Object.keys(store).length; }
};
const ctx = {
  console, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite,
  Object, Array, String, Number, Boolean, RegExp, Error,
  setTimeout, clearTimeout, TextEncoder, TextDecoder,
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
ctx.navigator = { userAgent: 'node' };
vm.createContext(ctx);
vm.runInContext(require('./src-join').core(), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;
FB.init();

/* ---------- 2) 读文案 ---------- */
const guideSrc = fs.readFileSync(path.join(ROOT, 'src/app/10-新手教程.js'), 'utf8');
const navSrc = fs.readFileSync(path.join(ROOT, 'src/core/08-维度选项.js'), 'utf8');
const ch = (title, next) => guideSrc.slice(guideSrc.indexOf("t: '" + title + "'"), guideSrc.indexOf("t: '" + next + "'"));

const fails = [];
const ok = (cond, msg, extra) => { if (!cond) fails.push(msg + (extra ? ' → ' + extra : '')); };

/* ---------- 3) 导航分组 ---------- */
/* v246：分组有两套（完整模式 NAV_GROUPS / 基本模式 NAV_GROUPS_BASIC），第 3 章讲的是基本模式那套 */
const basicStart = navSrc.indexOf('var NAV_GROUPS_BASIC');
const basicBlock = navSrc.slice(basicStart, navSrc.indexOf('];', basicStart));
const groups = [...navSrc.slice(0, basicStart).matchAll(/\{ k: '(\w+)', name: '([^']+)', mods:/g)].map((m) => m[2]);
const basicGroups = [...basicBlock.matchAll(/name: '([^']+)'/g)].map((m) => m[1]);
ok(groups.length >= 5, 'NAV_GROUPS 至少 5 组', String(groups.length));
ok(new Set(groups).size === groups.length, '分组重名：' + groups.join('/'));
ok(basicGroups.length === 2, 'NAV_GROUPS_BASIC 应为 2 组', String(basicGroups.length));

const ch3 = ch('日常只用五个入口', '客户付款对不上单子怎么办');
ok(ch3.length > 200, '找得到第 3 章');
ok(basicGroups.every((g) => ch3.includes(g)), '第 3 章要提到基本模式的两组名：' + basicGroups.join('/'));
[/\d+\s*个模块听着多/, /签了合同 \/ 开了发票，钱还没到/].forEach((re) => ok(!re.test(ch3), '第 3 章还有过期说法：' + re));
ok(/对账单/.test(ch3), '第 3 章没写「对账单」——收入管理是对账单口径');
ok(/收入管理[^<]*对账单|对账单[^<]*收入管理|按<b>对账单/.test(ch3), '「收入管理」与「对账单金额」没挂在一起');

/* ---------- 4) 勾稽项数：教程写的必须等于 FB.reconcile 真跑出来的 ---------- */
const rec = FB.reconcile();
const items = rec.items || [];
const kinds = { fail: 0, warn: 0, identity: 0 };
items.forEach((i) => { kinds[i.kind] = (kinds[i.kind] || 0) + 1; });
const ch7 = ch('数字对不上怎么办', '钱不够、账收不回');
ok(ch7.length > 200, '找得到第 7 章');
const num = (re) => { const m = ch7.match(re); return m ? parseInt(m[1], 10) : null; };
const nAll = num(/列 <b>(\d+) 项<\/b>/);
const nFail = num(/真核对 (\d+) 项/);
const nWarn = num(/提示项 (\d+) 项/);
const nId = num(/恒等 (\d+) 项/);
ok(nAll === items.length, '第 7 章写「' + nAll + ' 项」，实际 ' + items.length + ' 项');
ok(nFail === kinds.fail, '第 7 章写「真核对 ' + nFail + ' 项」，实际 ' + kinds.fail + ' 项');
ok(nWarn === kinds.warn, '第 7 章写「提示项 ' + nWarn + ' 项」，实际 ' + kinds.warn + ' 项');
ok(nId === kinds.identity, '第 7 章写「恒等 ' + nId + ' 项」，实际 ' + kinds.identity + ' 项');
ok(nFail + nWarn + nId === nAll, '三类加起来不等于总数：' + [nFail, nWarn, nId].join('+') + ' ≠ ' + nAll);

/* ---------- 5) 月结步数：名字要能对得上 wizardState ---------- */
const wiz = FB.wizardState();
const ch5 = ch('月底 20 分钟收尾', '报表怎么看');
ok(ch5.length > 200, '找得到第 5 章');
const stepNames = (wiz.steps || []).map((s) => s.name).filter(Boolean);
ok(stepNames.length > 0, 'wizardState 没有 steps');
ok(new RegExp(stepNames.length + ' 步').test(ch5), '第 5 章写的步数不是 ' + stepNames.length);
const missing = stepNames.filter((n) => !ch5.replace(/<[^>]+>/g, '').includes(n));
ok(missing.length === 0, '第 5 章漏了月结步骤：' + missing.join(' / '));

/* ---------- 6) 第 4/8 章里提到的入口，必须真存在 ---------- */
const toolsSrc = fs.readFileSync(path.join(ROOT, 'src/core/08-维度选项.js'), 'utf8');
const toolLabels = [...toolsSrc.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
const mojis = (t) => { const m = guideSrc.slice(guideSrc.indexOf("t: '" + t + "'")).match(/「([^」]+)」/g) || []; return m.map((x) => x.slice(1, -1)); };
const moduleNames = [...fs.readFileSync(path.join(ROOT, 'src/core/00-常量.js'), 'utf8').matchAll(/name: '([^']+)', badge/g)].map((m) => m[1]);
/* 工具菜单里的名字查 NAV_TOOLS，页面里的按钮（逐笔收付 / 互抵 / 数据体检）查整份界面源码 */
const appSrc = fs.readdirSync(path.join(ROOT, 'src/app')).map((f) => fs.readFileSync(path.join(ROOT, 'src/app', f), 'utf8')).join('\n');
const words = ['逐笔收付', '应收应付互抵', '数据体检', '现金预测', '应收催收', '预算管理', '月结向导', '数据勾稽校验'];
words.forEach((w) => ok(toolLabels.includes(w) || moduleNames.includes(w) || appSrc.includes(w),
  '教程提到的入口在代码里找不到：' + w));

/* ---------- 7) 主文档里的数字：README 的测试项数、使用说明的勾稽项数 ----------
   v171：这些数字原来全是手写的，v170 实测漂了 7 处（README 写 20 步/3124/1059，
   使用说明写 18 项/23 项）。项数由 unit/e2e 跑完写进 build/*.json，这里读来比。 */
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const manual = fs.readFileSync(path.join(ROOT, '使用说明.md'), 'utf8');
const countJson = (name) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'build', name), 'utf8')).n; }
  catch (e) { return null; }
};
const testSrc = fs.readFileSync(path.join(ROOT, 'tools/test-all.js'), 'utf8');
const stepCount = (testSrc.match(/\{\s*name:\s*'/g) || []).length;
const mStep = readme.match(/(\d+)\s*步体检/);
ok(mStep && +mStep[1] === stepCount, 'README 写「' + (mStep ? mStep[1] : '?') + ' 步体检」，实际 ' + stepCount + ' 步');
const nUnitDoc = (readme.match(/单测 (\d+)/) || [])[1];
const nUnitReal = countJson('unit-count.json');
if (nUnitReal != null) {
  ok(+nUnitDoc === nUnitReal, 'README 写「单测 ' + nUnitDoc + '」，实际 ' + nUnitReal + '（build/unit-count.json）');
}
const nE2eDoc = (readme.match(/浏览器端到端 (\d+) 项/) || [])[1];
const nE2eReal = countJson('e2e-count.json');
if (nE2eReal != null) {
  ok(+nE2eDoc === nE2eReal, 'README 写「浏览器端到端 ' + nE2eDoc + ' 项」，实际 ' + nE2eReal + '（build/e2e-count.json）');
  /* v288：原来只守 README，使用说明 4451 那句 1582 漂了两年没人发现 —— 一并钉住 */
  const mE2e2 = manual.match(/`node tools\/e2e\.js` (\d+) 项全过/);
  ok(mE2e2 && +mE2e2[1] === nE2eReal,
    '使用说明写「e2e ' + (mE2e2 ? mE2e2[1] : '?') + ' 项全过」，实际 ' + nE2eReal + ' 项');
}

const one = (re, label) => {
  const m = manual.match(re);
  ok(m, '使用说明里找不到「' + label + '」那句（写法变了就同步改 tools/copy-guard.js）');
  return m ? +m[1] : null;
};
const mAll = one(/一屏给出 \*\*(\d+) 项结果，分三组\*\*/, '一屏给出 N 项结果');
ok(mAll === items.length, '使用说明写「' + mAll + ' 项结果」，实际 ' + items.length + ' 项');
const mFail = one(/\*\*第一组：跨模块核对 (\d+) 项\*\*/, '第一组：跨模块核对 N 项');
ok(mFail === kinds.fail, '使用说明写「跨模块核对 ' + mFail + ' 项」，实际 ' + kinds.fail + ' 项');
const mWarn = one(/\*\*第二组：提示项 (\d+) 项\*\*/, '第二组：提示项 N 项');
ok(mWarn === kinds.warn, '使用说明写「提示项 ' + mWarn + ' 项」，实际 ' + kinds.warn + ' 项');
const mId = one(/\*\*跨模块核对 \d+ 项（真校验）\+ 提示项 \d+ 项（口径差异）\+ 定义性恒等 (\d+) 项（表内算术）\*\*/, '定义性恒等 N 项');
ok(mId === kinds.identity, '使用说明写「恒等 ' + mId + ' 项」，实际 ' + kinds.identity + ' 项');
const mSum = manual.match(/\*\*跨模块核对 (\d+) 项（真校验）\+ 提示项 (\d+) 项（口径差异）\+ 定义性恒等 (\d+) 项（表内算术）\*\*/);
if (mSum) {
  ok(+mSum[1] === kinds.fail && +mSum[2] === kinds.warn && +mSum[3] === kinds.identity,
    '使用说明「' + mSum.slice(1, 4).join('+') + '」与实际「' + [kinds.fail, kinds.warn, kinds.identity].join('+') + '」不符');
}
const mDone = one(/完成后：[^\n]*勾稽 (\d+) 项全绿/, '完成后：勾稽 N 项全绿');
ok(mDone === items.length, '使用说明「完成后…勾稽 ' + mDone + ' 项全绿」，实际 ' + items.length + ' 项');
const mMonth = one(/逐月翻一遍，(\d+) 项全绿再开始录新账/, '逐月翻一遍，N 项全绿');
ok(mMonth === items.length, '使用说明「逐月翻一遍，' + mMonth + ' 项全绿」，实际 ' + items.length + ' 项');
const mGreen = one(/绿色「数据勾稽 (\d+) 项全部通过/, '绿色「数据勾稽 N 项全部通过」');
ok(mGreen === items.length, '使用说明「数据勾稽 ' + mGreen + ' 项全部通过」，实际 ' + items.length + ' 项');
const mChap = one(/### 三、勾稽 (\d+) 项分三组/, '勾稽 N 项分三组');
ok(mChap === items.length, '使用说明「勾稽 ' + mChap + ' 项分三组」，实际 ' + items.length + ' 项');
const mTab = one(/\| 7 \| 勾稽全项通过 \| (\d+) 项是否全部对得上 \|/, '月结向导表第 7 步的勾稽项数');
ok(mTab === items.length, '使用说明「' + mTab + ' 项是否全部对得上」，实际 ' + items.length + ' 项');

/* ---------- 8) README 功能段与关账体检表的项数（v262 补：原来这两处没人盯，漂了 --）
   README 是给用户看的第一段文字，「勾稽 24 项 / 体检 11 项」这种数字漂了好几个版本都没人发现，
   因为 copy-guard 只盯教程章内的说法。这里把 README 功能段 + 54.2 表格行数也纳入。 */
const mReadmeRec = (readme.match(/数据勾稽校验（(\d+) 项）/) || [])[1];
ok(mReadmeRec != null, 'README 功能段找不到「数据勾稽校验（N 项）」那句');
if (mReadmeRec != null) ok(+mReadmeRec === items.length, 'README 写「数据勾稽校验 ' + mReadmeRec + ' 项」，实际 ' + items.length + ' 项');

/* 关账体检真实项数：真跑 closeCheck，拿它 add 出来的条数 */
const cc = (() => { try { return FB.closeCheck(); } catch (e) { return null; } })();
const ccN = cc ? (cc.items || cc.checks || []).length : 0;
ok(ccN > 0, 'closeCheck 没有返回检查项');
const mReadmeCc = (readme.match(/关账前一键体检（(\d+) 项自动检查/) || [])[1];
ok(mReadmeCc != null, 'README 功能段找不到「关账前一键体检（N 项自动检查」那句');
if (mReadmeCc != null) ok(+mReadmeCc === ccN, 'README 写「关账前一键体检 ' + mReadmeCc + ' 项」，实际 ' + ccN + ' 项');
/* README 里「N 项一遍跑完」只出现在 v50 图注里 —— 那是现行体检的截图说明，也要对得上；
   v50 的历史变更条目写的是当时的形态，用更严格的锚点避开它。 */
const mShot = (readme.match(/v50 关账前体检：(\d+) 项一遍跑完/) || [])[1];
if (mShot != null) ok(+mShot === ccN, 'README 图注写「' + mShot + ' 项一遍跑完」，实际 ' + ccN + ' 项');

/* 54.2 表格行数必须等于 closeCheck 真实条数（多了少了都是说明书没跟上） */
const m542 = manual.match(/### 54\.2 它查什么（(\d+) 项）([\s\S]*?)\n### /);
if (m542) {
  const rows = (m542[2].match(/^\|(?!\s*检查项)(?!\s*-)[^|\n]*\|/gm) || []).length;
  ok(rows === ccN, '使用说明 54.2 表格有 ' + rows + ' 行，closeCheck 实际 ' + ccN + ' 项');
  ok(+m542[1] === ccN, '使用说明 54.2 括号写 ' + m542[1] + ' 项，closeCheck 实际 ' + ccN + ' 项');
}

/* v288 起本地备份可设口令：教程第 9 章、使用说明 30.1、界面 #bkPass 三处要一起说，
   免得界面加了加密而教程还只写「导出 JSON」 */
const bkSrc = fs.readFileSync(path.join(ROOT, 'src/app/20-备份与恢复.js'), 'utf8');
const hasPassUi = /id="bkPass"/.test(bkSrc);
if (hasPassUi) {
  ok(/可选口令/.test(guideSrc) && /PBKDF2/.test(guideSrc),
    '备份弹窗有口令框，但应用内新手教程第 9 章没说明「可选口令 / PBKDF2」');
  ok(/可选口令（v288 起）/.test(manual) && /PBKDF2/.test(manual),
    '备份弹窗有口令框，但使用说明 30.1 没说明「可选口令 / PBKDF2」');
}

if (fails.length) {
  console.log('\n✗ 文案与代码对不上：');
  fails.forEach((f) => console.log('  · ' + f));
  process.exit(1);
}
console.log('✓ 教程与代码一致（' + groups.length + ' 组导航 / 勾稽 ' + items.length + ' 项（' +
  [kinds.fail, kinds.warn, kinds.identity].join('+') + '）/ 月结 ' + stepNames.length + ' 步）');
