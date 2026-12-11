#!/usr/bin/env node
/**
 * 文案与导航对齐检查（v100.1）
 * 起因：v100 把侧栏重排成六组，教程里还写着「15 个模块」「签合同→收入管理」，
 * 用户一眼看出来「这里没改吗」。这类错不是代码 bug，没有测试会红，只能专盯。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const guideSrc = fs.readFileSync(path.join(ROOT, 'src/app/10-新手教程.js'), 'utf8');
const navSrc = fs.readFileSync(path.join(ROOT, 'src/core/08-维度选项.js'), 'utf8');

const fails = [];
const ok = (cond, msg, extra) => { if (!cond) fails.push(msg + (extra ? ' → ' + extra : '')); };

// 1) 导航里的组名
const groups = [...navSrc.matchAll(/\{ k: '(\w+)', name: '([^']+)', mods:/g)].map((m) => m[2]);
ok(groups.length >= 5, 'NAV_GROUPS 至少 5 组', String(groups.length));

// 2) 教程第 3 章（日常只做四件事）必须跟着导航走
const ch3 = guideSrc.slice(guideSrc.indexOf("t: '日常只做四件事'"), guideSrc.indexOf("t: '客户付款对不上单子怎么办'"));
ok(ch3.length > 200, '找得到教程第 3 章');
const used = groups.filter((g) => ch3.includes(g));
ok(used.length >= 4, '第 3 章至少提到 4 个当前分组名', used.join('/'));

// 3) 教程里不许再出现过期口径
[/\d+\s*个模块听着多/, /签了合同 \/ 开了发票，钱还没到/].forEach((re) => {
  ok(!re.test(ch3), '第 3 章还有过期说法：' + re);
});

// 4) 收入管理必须写明「按对账单金额」
ok(/对账单/.test(ch3), '第 3 章没写「对账单」——收入管理是对账单口径');
ok(/收入管理[^<]*对账单|对账单[^<]*收入管理|按<b>对账单/.test(ch3), '没把「收入管理」与「对账单金额」挂在一起');

// 5) 侧栏分组名与模块清单不重复（防手滑写成两组同名）
ok(new Set(groups).size === groups.length, '分组重名：' + groups.join('/'));

if (fails.length) {
  console.log('\n✗ 文案与导航对不上：');
  fails.forEach((f) => console.log('  · ' + f));
  process.exit(1);
}
console.log('✓ 教程与导航一致（' + groups.length + ' 组，第 3 章用了 ' + used.length + ' 个组名，收入口径写的是对账单）');
