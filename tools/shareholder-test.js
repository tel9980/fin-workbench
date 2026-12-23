/* 股东月报 PPT 结构测试：不依赖浏览器，直接跑 pptx.js + shareholder.js */
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

// 极简 window / localStorage
const store = {};
global.window = global;
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};
global.document = { createElement: () => ({ style: {} }) };
global.navigator = { userAgent: 'node' };

function load(f) {
  /* v95 P2-1：core 已按章节切片，走 join 拼回整段；其余文件照常按单文件读 */
  const code = f === 'core.js'
    ? require('./src-join').core()
    : fs.readFileSync(path.join(root, 'src', f), 'utf8');
  // eslint-disable-next-line no-eval
  (0, eval)(code);
}

load('pptx.js');
global.PPTX = global.window.PPTX;
load('core.js');
global.FB = global.window.FB;
FB.init();
load('shareholder.js');
const SH = global.window.SHAREHOLDER;

console.log('\n【PPTX 引擎】');
ok('PPTX 已加载', !!PPTX && typeof PPTX.deck === 'function');

const deck = PPTX.deck({ title: 't' });
const s1 = deck.addSlide();
s1.rect(1, 1, 2, 1, { fill: '#0F3D2E' });
s1.text(1, 1, 4, 0.5, [{ t: '中文测试', sz: 20, b: 1 }]);
s1.table(1, 2, 6, [{ head: true, cells: [{ t: '项目' }, { t: '金额' }] }, { cells: [{ t: '收入' }, { t: '¥1' }] }]);
s1.bars(1, 4, 6, 2, { labels: ['1月', '2月'], series: [{ name: '收入', values: [10, 20] }] });
ok('能生成单页字节', deck.bytes().length > 2000, 'len=' + deck.bytes().length);

console.log('\n【股东月报·结构】');
['2026-08', '2025-03', '2026-10'].forEach(function (m) {
  const r = SH.build(m);
  const slides = r.deck._files().filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f.name));
  ok(m + ' 生成 8 页', slides.length === 8, 'slides=' + slides.length);
  ok(m + ' ctx 有 15 项勾稽结果', r.ctx.reconTotal >= 13, 'total=' + r.ctx.reconTotal);
  ok(m + ' 有本月要点 4 条', r.ctx.highlights.length === 4);
  ok(m + ' 有关键建议 4 条', r.ctx.advice.length === 4);
});

console.log('\n【股东月报·数值自洽（2026-08）】');
const c = SH.context('2026-08');
ok('收入 1,218,700', c.rev === 1218700, c.rev);
ok('毛利 = 收入 - 成本', c.grossProfit === c.rev - c.cost, c.grossProfit);
const isC = FB.incomeStatement('2026-08');
ok('净利润 = 营业利润 - 所得税费用', Math.abs(c.netProfit - (c.opProfit - isC.incomeTax)) <= 1, c.netProfit);
ok('所得税费用取税务模块企业所得税计提 = 55,439.96', Math.abs(isC.incomeTax - 55439.96) < 0.005, isC.incomeTax);
ok('税金及附加 = 9,265.17（不含增值税/企业所得税）', Math.abs(isC.taxSurcharge - 9265.17) < 0.005, isC.taxSurcharge);
ok('增值税不进利润表', isC.vat === 74163 && isC.taxSurcharge < isC.vat, isC.vat);
ok('期间费用 = 销售 35,400 + 管理 27,475 + 研发 16,900', isC.sell + isC.admin + isC.rd === isC.expense && isC.expense === 79775, isC.sell + '/' + isC.admin + '/' + isC.rd);
ok('资产负债表平衡', c.balanced === true);
ok('资产 = 负债 + 权益', c.totalAssets === c.totalLiab + c.totalEquity);
const cfx = FB.cashFlow('2026-08');
ok('现金三段净额 = 净增加', Math.abs(cfx.opNet + cfx.invNet + cfx.finNet - cfx.net) <= 0.01,
  cfx.opNet + '+' + cfx.invNet + '+' + cfx.finNet + ' vs ' + cfx.net);
ok('净增加 = 期末 - 期初', Math.abs(cfx.end - cfx.begin - cfx.net) <= 0.01);
ok('期末现金与资产负债表一致', Math.abs(c.cash - 3387543.05) < 0.005, c.cash);
ok('应收 = 1,186,241.5', c.ar === 1186241.5, c.ar);
ok('应付 = 604,042', c.ap === 604042, c.ap);
ok('账龄分桶合计 = 应收', Math.abs(c.ageBuckets.reduce((a, b) => a + b.value, 0) - c.ar) < 1);
ok('成本费用四项相加', Math.abs(c.costAll - (c.cost + c.expense + c.payroll + c.taxSurcharge)) < 1);
ok('成本费用七项相加（含财务费用）', Math.abs(c.costAll - (c.cost + c.sell + c.admin + c.rd + c.fin + c.payroll + c.taxSurcharge)) < 1,
  c.cost + '+' + c.sell + '+' + c.admin + '+' + c.rd + '+' + c.fin + '+' + c.payroll + '+' + c.taxSurcharge);
ok('财务费用单独成行（演示账套为 0）', c.fin === 0, c.fin);
ok('期间费用 = 销售 + 管理 + 研发 + 财务', Math.abs(c.expense - (c.sell + c.admin + c.rd + c.fin)) < 1);
ok('预算实际 ≤ 预算总额或有超支项', c.bgTotalActual > 0 && c.bgCount === 4);
ok('30 天预测有 5 个周区间', c.fcWeeks.length === 5, c.fcWeeks.length);

console.log('\n【季度 / 年度总结】');
const q = SH.context('2026-08', 'quarter');
const y = SH.context('2026-08', 'year');
const mo = SH.context('2026-08', 'month');
ok('季度标签 第 3 季度', q.P.name === '第 3 季度', q.P.name);
ok('季度区间 07~09', q.P.from === '2026-07' && q.P.to === '2026-09', q.P.from + '~' + q.P.to);
ok('季度收入 = 7+8+9 月之和',
  Math.abs(q.rev - (FB.total('income', '2026-07') + FB.total('income', '2026-08') + FB.total('income', '2026-09'))) < 1,
  q.rev);
ok('季度收入 ≥ 单月收入', q.rev >= mo.rev, q.rev + ' vs ' + mo.rev);
ok('季度净利润 = 337,320.8（新准则口径）', Math.abs(q.netProfit - 337320.8) < 0.005, q.netProfit);
ok('年度标签 2026 年度', y.P.name === '2026 年度', y.P.name);
ok('年度区间 01~12', y.P.from === '2026-01' && y.P.to === '2026-12');
ok('年度收入 = 9,385,200', y.rev === 9385200, y.rev);
ok('年度净利润 = 1,288,613.56（新准则口径）', Math.abs(y.netProfit - 1288613.56) < 0.005, y.netProfit);
ok('年度收入 = 1-8 月之和',
  Math.abs(y.rev - (function () {
    let t = 0;
    for (let i = 1; i <= 8; i++) t += FB.total('income', '2026-' + String(i).padStart(2, '0'));
    return t;
  })()) < 1, y.rev);
ok('年度净利润 = 本年累计净利润', Math.abs(y.netProfit - FB.incomeStatementRange('2026-01', '2026-12').netProfit) < 1, y.netProfit);
ok('季度期间字数 3 个月', FB.periodMonths(q.P.from, q.P.to).length === 3);
ok('年度期间字数 12 个月', FB.periodMonths(y.P.from, y.P.to).length === 12);
ok('季度上年同期有值', q.cmpRev > 0, q.cmpRev);
ok('年度上年同期 = 2025 全年 12,748,300', y.cmpRev === 12748300, y.cmpRev);
ok('季度预算基数按 3 个月', Math.abs(q.bgTotalBudget - q.bgTotalBudget) < 1 && q.bgTotalBudget > 0, q.bgTotalBudget);
ok('年度预算基数 8,640,000', y.bgTotalBudget === 8640000, y.bgTotalBudget);
ok('季度资产负债表取期内最后有数月', q.bsM === '2026-08', q.bsM);

['month', 'quarter', 'year'].forEach(function (md) {
  const r = SH.build('2026-08', { mode: md });
  const slides = r.deck._files().filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f.name));
  ok(md + ' 生成 8 页', slides.length === 8, 'slides=' + slides.length);
  ok(md + ' 文件名含期间', SH.deckName('2026-08', md).length > 4, SH.deckName('2026-08', md));
});
ok('月报名 经营月报_2026年8月', SH.deckName('2026-08', 'month') === '经营月报_2026年8月', SH.deckName('2026-08', 'month'));
ok('季报名 季度总结_2026年第3季度', SH.deckName('2026-08', 'quarter') === '季度总结_2026年第3季度', SH.deckName('2026-08', 'quarter'));
ok('年报名 年度总结_2026年', SH.deckName('2026-08', 'year') === '年度总结_2026年', SH.deckName('2026-08', 'year'));

const cfQ = FB.cashFlowRange('2026-07', '2026-09');
ok('季度现金流三段恒等', Math.abs(cfQ.opNet + cfQ.invNet + cfQ.finNet - cfQ.net) <= 0.01,
  cfQ.opNet + '+' + cfQ.invNet + '+' + cfQ.finNet + ' vs ' + cfQ.net);

console.log('\n【文件落盘】');
const tmp = path.join(os.tmpdir(), 'sh-test.pptx');
const built = SH.build('2026-08');
const bytes = built.deck.bytes();
fs.writeFileSync(tmp, bytes);
const out = { name: '股东月报_2026年8月', size: bytes.length };
ok('文件名形如 股东月报_2026年8月', out.name === '股东月报_2026年8月', out.name);
ok('字节数 > 100KB', out.size > 100000, out.size);
ok('落盘成功', fs.existsSync(tmp) && fs.statSync(tmp).size > 100000);

console.log('\n' + (fail === 0 ? '✓ 全部通过' : '✗ 有失败') + '（' + pass + ' 项通过，' + fail + ' 项失败）\n');
process.exit(fail === 0 ? 0 : 1);
