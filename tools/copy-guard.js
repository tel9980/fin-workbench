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
const groups = [...navSrc.matchAll(/\{ k: '(\w+)', name: '([^']+)', mods:/g)].map((m) => m[2]);
ok(groups.length >= 5, 'NAV_GROUPS 至少 5 组', String(groups.length));
ok(new Set(groups).size === groups.length, '分组重名：' + groups.join('/'));

const ch3 = ch('日常只做四件事', '客户付款对不上单子怎么办');
ok(ch3.length > 200, '找得到第 3 章');
ok(groups.filter((g) => ch3.includes(g)).length >= 4, '第 3 章至少提到 4 个当前分组名');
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

if (fails.length) {
  console.log('\n✗ 文案与代码对不上：');
  fails.forEach((f) => console.log('  · ' + f));
  process.exit(1);
}
console.log('✓ 教程与代码一致（' + groups.length + ' 组导航 / 勾稽 ' + items.length + ' 项（' +
  [kinds.fail, kinds.warn, kinds.identity].join('+') + '）/ 月结 ' + stepNames.length + ' 步）');
