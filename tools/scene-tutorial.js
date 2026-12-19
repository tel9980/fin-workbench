#!/usr/bin/env node
/* scene-tutorial.js —— 按《小会计操作卡》走一遍：用界面「建账向导」新建一本账，
   再用模拟数据把 9 张卡的关键动作点一遍。任何一步点不出东西、算错、或页面报错都算红。
   用法：node tools/scene-tutorial.js [--keep]
*/
const path = require('path');
const fs = require('fs');
const { chromium } = require(require.resolve('playwright-core', { paths: ['/workspace/cf-md-notes/node_modules', __dirname + '/../node_modules'] }));

const CHROME = process.env.PW_CHROMIUM || '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome';
const FILE = path.resolve(__dirname, '..', '财务系统.html');

let pass = 0, fail = 0;
function ok(name, cond, actual) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (actual !== undefined ? '  实际=' + String(actual).slice(0, 160) : '')); }
}
const settle = (p, ms) => p.waitForTimeout(ms || 300);

(async () => {
  if (!fs.existsSync(FILE)) { console.error('先 node build.js'); process.exit(1); }
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto('file://' + FILE);
  await settle(page, 700);

  console.log('\n— 第一步：界面上「直接建账」（教程入口）');
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button,a')].filter((x) => /直接建账/.test(x.innerText || ''))[0];
    if (b) b.click();
  });
  await settle(page, 600);
  const wz = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return mk ? { open: true, title: mk.innerText.slice(0, 60), hasName: !!mk.querySelector('#ibName'), hasStart: !!mk.querySelector('#ibStart') } : { open: false };
  });
  ok('点「直接建账」开出建账向导', wz.open === true && wz.hasName === true, JSON.stringify(wz));
  ok('向导第一步有「启用年月」', wz.hasStart === true, '');

  console.log('\n— 第二步：填名称 / 启用月 / 期初，走到完成');
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    mk.querySelector('#ibName').value = '教程演示公司';
    mk.querySelector('#ibStart').value = '2026-12';
    mk.querySelector('#ibNext').click();
  });
  await settle(page, 400);
  const st2 = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { on: !!(mk.querySelector('.init-pane[data-ip="1"].on')), fields: [...mk.querySelectorAll('.init-pane[data-ip="1"] input')].map((i) => i.id).join(',') };
  });
  ok('第二步是期初（货币资金/应收/应付/…）', st2.on === true && /ibMoney/.test(st2.fields) && /ibRecv/.test(st2.fields), st2.fields);
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const set = (id, v) => { const el = mk.querySelector('#' + id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('ibMoney', 120000); set('ibRecv', 30000); set('ibPay', 10000);
    set('ibOrig', 0); set('ibDep', 0); set('ibEquity', 140000); set('ibTax', 5);
    mk.querySelector('#ibNext').click();
  });
  await settle(page, 400);
  const st3 = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return { on: !!(mk.querySelector('.init-pane[data-ip="2"].on')), modes: [...mk.querySelectorAll('input[name="ibMode"]')].map((i) => i.value).join(',') };
  });
  ok('第三步问你演示数据怎么处理', st3.on === true && /blank/.test(st3.modes), JSON.stringify(st3));
  await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const b = [...mk.querySelectorAll('button')].filter((x) => /完成，开始记账/.test(x.innerText))[0];
    b.click();
  });
  await settle(page, 900);
  const after = await page.evaluate(() => ({
    month: window.FBApp.state.month,
    book: (FB.books().filter((b) => b.current)[0] || {}).name,
    start: FB.db.meta.bookStart, demo: FB.db.meta.demo,
    recs: Object.keys(FB.db.records).reduce((n, k) => n + (FB.db.records[k] || []).length, 0),
    months: (FB.MONTHS || []).join(','),
    opening: FB.opening ? FB.opening() : null
  }));
  ok('建账后账套名/启用月对', after.book === '教程演示公司' && after.start === '2026-12', JSON.stringify(after).slice(0, 200));
  /* 清空演示数据后只该剩两张期初挂账单（应收 3 万 / 应付 1 万），这是向导自己说的「自动生成两张期初挂账单据」 */
  ok('建账后只剩两张期初挂账单', after.recs === 2 && after.demo === false, 'recs=' + after.recs);
  ok('建账后停在启用月，不是演示截止月', after.month === '2026-12', after.month);
  ok('月份列表给足 12 个月（启用月 + 11）', /2027-11$/.test(after.months), after.months.slice(-20));
  ok('期初落库（现金 12 万 / 应收 3 万 / 应付 1 万）',
    after.opening && +after.opening.cash === 120000 && +after.opening.receivable === 30000 && +after.opening.payable === 10000,
    JSON.stringify(after.opening));

  const shotDir = process.env.SCENE_SHOT_DIR || '';
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'scene-tutorial-1.png'), fullPage: false });

  console.log('\n— 第三步：模拟数据（新账套里录一个月）');
  const seed = await page.evaluate(() => {
    const R = [];
    const add = (kind, r) => { R.push(FB.addRecord(kind, r)); };
    add('receivable', { date: '2026-12-03', title: '货款 A', customer: '华东商贸', amount: 18800, status: '已完成', invoiced: true, taxRate: 0.13 });
    add('receivable', { date: '2026-12-08', title: '货款 B', customer: '恒信实业', amount: 9500, status: '已完成' });
    add('payable', { date: '2026-12-04', title: '加工费', supplier: '城市服务', amount: 8600, status: '已完成' });
    add('expense', { date: '2026-12-05', title: '办公室租金', amount: 5000, cat: '房租', account: 'G银行' });
    add('income', { date: '2026-12-06', title: '服务费', amount: 3000, cat: '服务', account: 'N银行' });
    add('fund', { date: '2026-12-07', title: '收货款 A', party: '华东商贸', dim: '流入', amount: 18800, status: '已完成', account: 'G银行', cashFlow: '经营' });
    add('fund', { date: '2026-12-09', title: '房租', party: '房东', dim: '流出', amount: 5000, status: '已完成', account: 'G银行', cashFlow: '经营' });
    FB.save(true);
    return { errs: R.filter((x) => x && x.error).map((x) => x.error), n: R.length };
  });
  await settle(page, 500);
  ok('模拟数据 7 笔能录进去（无报错）', seed.errs.length === 0, seed.errs.join(' | '));
  await page.evaluate(() => { window.FBApp.render(); });
  await settle(page, 400);

  console.log('\n— 第四步：走操作卡的动作');
  // 卡①：一张单点「收清」
  const card1 = await page.evaluate(() => {
    window.FBApp.state.mod = 'receivable'; window.FBApp.state.month = '2026-12'; window.FBApp.state.page = 1; window.FBApp.render();
    return true;
  });
  await settle(page, 500);
  const hasRow = await page.evaluate(() => !!document.querySelector('[data-act="collectrow"],[data-collect],button[data-rowact]'));
  ok('应收列表有单行', await page.evaluate(() => document.querySelectorAll('table.data tbody tr').length >= 2), '');
  // 逐笔收付入口
  const entry = await page.evaluate(() => {
    const ids = ['flowbatch', 'splitpay', 'claims'];
    return ids.map((id) => ({ id, has: !!document.querySelector('[data-act="' + id + '"]') }));
  });
  ok('工具栏有「逐笔收付」入口', entry.some((x) => x.has), JSON.stringify(entry));

  console.log('\n— 第四步之二：卡① 收清 / 卡④ 结清抹零 / 卡⑤ 逐笔收付');
  const fb = await page.evaluate(() => {
    /* 操作卡写的是「应收催收 → 工具栏逐笔收付」，也就是 collect 模块，不是 receivable */
    window.FBApp.state.mod = 'collect'; window.FBApp.state.month = '2026-12'; window.FBApp.render();
    const b = document.querySelector('[data-act="flowBatch"]');
    if (!b) return { found: false };
    b.click();
    return { found: true };
  });
  await settle(page, 700);
  const fbBody = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return mk ? mk.innerText.replace(/\s+/g, ' ') : '';
  });
  ok('卡⑤「逐笔收付」能开', fb.found === true && fbBody.length > 20, fbBody.slice(0, 100));
  ok('卡⑤ 表里有「税率」列', /税率/.test(fbBody), fbBody.slice(0, 120));
  ok('卡④ 有「差额冲平」勾选', /差额冲平/.test(fbBody), '');
  await page.evaluate(() => { window.FBApp.closeAllModals && window.FBApp.closeAllModals(); window.FBApp.state.mod = 'receivable'; window.FBApp.render(); });
  await settle(page, 400);

  /* 卡①：一行右端「收清」 —— 走的是 window.confirm，弹窗默认被脚本接受 */
  const before1 = await page.evaluate(() => {
    const r = FB.db.records.receivable.filter((x) => /货款 A/.test(x.title))[0];
    return { open: +r.openAmt, funds: (FB.db.records.fund || []).length };
  });
  await page.evaluate(() => {
    const tr = [...document.querySelectorAll('table.data tbody tr')].filter((t) => /货款 A/.test(t.innerText))[0];
    const b = tr && [...tr.querySelectorAll('button')].filter((x) => x.getAttribute('data-act') === 'settleFull')[0];
    if (b) b.click();
  });
  await settle(page, 900);
  const after1 = await page.evaluate(() => {
    const r = FB.db.records.receivable.filter((x) => /货款 A/.test(x.title))[0];
    return { open: +r.openAmt, status: r.status, funds: (FB.db.records.fund || []).length,
      lastFund: (FB.db.records.fund || []).slice(-1)[0] || null };
  });
  ok('卡① 点「收清」后这张单结清', before1.open > 0 && after1.open < 0.005 && /已完成/.test(after1.status), JSON.stringify(after1).slice(0, 120));
  ok('卡① 同时生成一条资金流水', after1.funds === before1.funds + 1, before1.funds + '→' + after1.funds);

  /* 卡④：3,180 的单收 3,150，差 30 冲平 */
  const mo = await page.evaluate(() => {
    FB.addRecord('receivable', { date: '2026-12-10', title: '抹零测试单', customer: '零散客户', amount: 3180, status: '已完成' });
    FB.save(true);
    window.FBApp.render();
    return true;
  });
  await settle(page, 500);
  const zeroRes = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('table.data tbody tr')].filter((t) => /抹零测试单/.test(t.innerText))[0];
    const b = tr && [...tr.querySelectorAll('button')].filter((x) => x.getAttribute('data-act') === 'settleFlatDoc')[0];
    if (!b) return { found: false };
    b.click();
    return { found: true };
  });
  await settle(page, 700);
  const zeroBody = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return mk ? { txt: mk.innerText.replace(/\s+/g, ' '), inps: [...mk.querySelectorAll('input')].map((i) => i.id) } : null;
  });
  ok('卡④「结清抹零」能开', zeroRes.found === true && !!zeroBody, JSON.stringify(zeroRes));
  ok('卡④ 弹窗里写清楚差额上限', /500|抹零|上限/.test(zeroBody ? zeroBody.txt : ''), '');

  console.log('\n— 第五步：月结向导在空月能开');
  await page.evaluate(() => { window.FBApp.state.mod = 'overview'; window.FBApp.state.month = '2026-12'; window.FBApp.render(); });
  await settle(page, 400);
  const wzOpen = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button,a')].filter((x) => /月结向导|月末处理/.test(x.innerText || ''))[0];
    if (!b) return { found: false };
    b.click();
    return { found: true };
  });
  await settle(page, 800);
  const wzBody = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    return mk ? mk.innerText.replace(/\s+/g, ' ').slice(0, 220) : '';
  });
  ok('「月结向导」能打开', wzOpen.found === true && wzBody.length > 10, wzBody.slice(0, 100));
  ok('月结向导没报错、有月份标题', /2026-12|12 月|12月/.test(wzBody), wzBody.slice(0, 120));

  await page.evaluate(() => window.FBApp.closeAllModals && window.FBApp.closeAllModals());
  await settle(page, 300);

  console.log('\n— 第六步：建账时期初全填 0 的人，第一步也该算做完');
  const zeroBook = await page.evaluate(() => {
    FB.initBook({ name: '零期初公司', start: '2026-12', mode: 'blank',
      opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
    window.FBApp.state.mod = 'overview'; window.FBApp.state.month = '2026-12'; window.FBApp.render();
    const t = document.body.innerText;
    return { txt: t.slice(t.indexOf('开始用'), t.indexOf('开始用') + 260).replace(/\s+/g, ' '), at: !!FB.db.meta.openingAt };
  });
  ok('期初全 0 也留下「确认过」的痕迹', zeroBook.at === true, '');
  ok('「开始用」第 1 步写清「已确认：都是 0」', /已确认：现金\/银行\/应收\/应付都是 0/.test(zeroBook.txt), zeroBook.txt.slice(0, 200));
  /* 期初导入弹窗顶上要能看出「现在是什么、哪天确认过」（v164） */
  const opTip = await page.evaluate(() => {
    /* 第 1 步做完后概览不再有这个按钮，所以走导出的入口（工具区「期初余额导入」同一个函数） */
    if (window.FBApp.openOpeningImport) window.FBApp.openOpeningImport();
    const mk = [...document.querySelectorAll('.modal')].pop();
    const now = mk && mk.querySelector('#opNow');
    const txt = now ? now.innerText.replace(/\s+/g, ' ') : '';
    if (window.FBApp.closeAllModals) window.FBApp.closeAllModals();
    return { opened: !!mk, txt };
  });
  ok('期初弹窗能开', opTip.opened === true, '');
  ok('顶上写明当前期初与确认日期', /当前期初/.test(opTip.txt) && /确认过（全部为 0）/.test(opTip.txt), opTip.txt);
  ok('「开始用」第 1 步直接算完成，不再催', /填一次期初余额[^去]*已完成/.test(zeroBook.txt) || !/填一次期初余额/.test(zeroBook.txt), zeroBook.txt.slice(0, 160));

  /* v165：停在启用月要有一句话解释「上一月为什么是灰的」 */
  const edge = await page.evaluate(() => {
    const e = document.querySelector('.period-edge');
    const prev = document.querySelector('[data-act="month-prev"]');
    return { txt: e ? e.innerText.replace(/\s+/g, ' ') : '', prevDisabled: prev ? !!prev.disabled : null };
  });
  /* v166：上一月不再禁死 —— 停在启用月还能往前回看 3 个月（只读） */
  ok('「上一月」在启用月可以点（往前回看）', edge.prevDisabled === false, '');
  ok('旁边写着「这是账套启用月…只能看、不能记」', /账套启用月/.test(edge.txt) && /只能看/.test(edge.txt) && /2026年12月/.test(edge.txt), edge.txt);

  /* v166：真点三下 → 走到建账前 3 个月；第四下才禁用；顶上黄条说清「只能看」 */
  const peek = await page.evaluate(async () => {
    const prev = () => document.querySelector('[data-act="month-prev"]');
    const log = { months: [], banner: '', disabledAt: null, writeBlocked: null, edge: '' };
    for (let i = 0; i < 4; i++) {
      const b = prev();
      if (!b || b.disabled) { log.disabledAt = i; break; }
      b.click();
      await new Promise((r) => setTimeout(r, 120));
      log.months.push(FBApp.state.month);
      const bar = document.querySelector('.peek-bar');
      if (bar && !log.banner) log.banner = bar.innerText.replace(/\s+/g, ' ');
    }
    log.edge = ((document.querySelector('.period-edge') || {}).innerText || '').replace(/\s+/g, ' ');
    /* 建账前的月份不许记账 */
    const r = FB.addRecord('income', { date: '2026-09-15', amount: 100, party: '某户', title: '建账前' });
    log.writeBlocked = r === null;
    return log;
  });
  ok('往前能走到建账前 3 个月（2026-11/10/09）', peek.months.join(',') === '2026-11,2026-10,2026-09', peek.months.join(','));
  ok('到建账前第 3 个月后「上一月」才禁用', peek.disabledAt === 3, String(peek.disabledAt));
  ok('顶上黄条写明「建账之前、只能看不能记」', /建账之前的月份/.test(peek.banner) && /只能看、不能记/.test(peek.banner), peek.banner.slice(0, 120));
  ok('止点文案改成「最多回看 3 个月」', /最多回看 3 个月/.test(peek.edge) && /2026年12月/.test(peek.edge), peek.edge);
  ok('建账之前的月份记不进去（写入被拦）', peek.writeBlocked === true, '');
  ok('回看月的现金余额是 0，不是把期初摊到前面', await page.evaluate(() => {
    const s = FB.db.series && FB.db.series.fund || {};
    return s['2026-09'] === 0 && s['2026-10'] === 0 && s['2026-11'] === 0;
  }), '');

  /* v165：期初「重新确认」入口 */
  const again = await page.evaluate(() => {
    if (window.FBApp.openOpeningImport) window.FBApp.openOpeningImport();
    const mk = [...document.querySelectorAll('.modal')].pop();
    const b = mk && mk.querySelector('#opAgain');
    if (b) b.click();
    const after = window.FB.db.meta.openingAt;
    const txt = (mk && mk.querySelector('#opNow')) ? mk.querySelector('#opNow').innerText.replace(/\s+/g, ' ') : '';
    if (window.FBApp.closeAllModals) window.FBApp.closeAllModals();
    return { hasBtn: !!b, after, txt };
  });
  ok('期初弹窗有「重新确认一次」', again.hasBtn === true, '');
  ok('点完时间戳还在、金额不动', !!again.after && again.txt.indexOf('确认过（全部为 0）') >= 0, again.txt.slice(0, 80));

  console.log('\n— 第七步：其余入口在新账套里都能打开（不能是死按钮）');
  /* v221 起建账向导默认落基本模式（v226 起 10 个日常模块），银行对账等入口只在完整模式出现；
     这一步要验的是「入口不是死按钮」，所以先切完整模式再点。 */
  await page.evaluate(() => { if (FB.setMode) FB.setMode('full'); window.FBApp.render(); });
  await settle(page, 400);
  const openers = [];
  const tryEntry = async (label, mod, pick) => {
    await page.evaluate((m) => { if (m) { window.FBApp.state.mod = m; window.FBApp.render(); } }, mod || null);
    await settle(page, 400);
    const clicked = await page.evaluate((src) => {
      const f = new Function('return ' + src);
      const b = f();
      if (!b) return false;
      b.click();
      return true;
    }, pick);
    await settle(page, 600);
    const got = await page.evaluate(() => {
      const mk = [...document.querySelectorAll('.modal')].pop();
      const txt = mk ? mk.innerText.replace(/\s+/g, ' ').slice(0, 200) : '';
      if (window.FBApp.closeAllModals) window.FBApp.closeAllModals();
      return { open: !!mk, txt };
    });
    openers.push({ label, clicked, ...got });
  };
  await tryEntry('导入批次（还没导过）', 'receivable', "document.querySelector('[data-act=\"stmtBatches\"]')");
  await tryEntry('余额调节表', 'bankrec', "document.querySelector('[data-act=\"bankRecon\"]')");
  /* 待开票清单的入口在「收入 × 开票对照」弹窗的页脚里（v94 P1-2），不是模块工具栏 */
  await page.evaluate(() => { if (window.FBApp.openBillCompare) window.FBApp.openBillCompare('2026-12'); });
  await settle(page, 700);
  const billCmp = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const b = mk && mk.querySelector('[data-uninv]');
    if (!b) return { hasModal: !!mk, clicked: false };
    b.click();
    return { hasModal: true, clicked: true };
  });
  await settle(page, 700);
  const uninv = await page.evaluate(() => {
    const mk = [...document.querySelectorAll('.modal')].pop();
    const txt = mk ? mk.innerText.replace(/\s+/g, ' ').slice(0, 200) : '';
    if (window.FBApp.closeAllModals) window.FBApp.closeAllModals();
    return txt;
  });
  openers.push({ label: '待开票清单', clicked: billCmp.clicked, open: /待开票/.test(uninv), txt: uninv });
  openers.forEach((x) => ok('入口能点：' + x.label, x.clicked === true, '按钮不存在'));
  openers.filter((x) => x.clicked).forEach((x) => ok('入口能开：' + x.label, x.open === true && x.txt.length > 8, x.txt.slice(0, 120)));
  ok('至少测到 3 个入口', openers.filter((x) => x.clicked).length >= 3, openers.map((x) => x.label + ':' + x.clicked).join(' / '));
  /* v165：空态语气统一 —— 待开票说「不用做什么」，导入批次说「去…弄一份」 */
  const unTxt = (openers.filter((x) => x.label === '待开票清单')[0] || {}).txt || '';
  const impTxt = (openers.filter((x) => /导入批次/.test(x.label))[0] || {}).txt || '';
  ok('待开票空态说「不用做什么」', /不用做什么/.test(unTxt), unTxt.slice(0, 90));
  ok('导入批次空态说「去…弄一份」', /还没有导入过的对账单/.test(impTxt) && /弄一份/.test(impTxt), impTxt.slice(0, 90));

  const errNow = errs.filter((e) => !/Download the React|favicon/.test(e));
  ok('全程页面无 JS 报错', errNow.length === 0, errNow.slice(0, 3).join(' | '));

  console.log('\n────────────────────────────────────────');
  console.log(fail ? ('✗ 未通过 ' + fail + ' 项 / 通过 ' + pass + ' 项') : ('✓ 全部通过（' + pass + ' 项）'));
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ 脚本自身出错：', e && e.message); process.exit(2); });
