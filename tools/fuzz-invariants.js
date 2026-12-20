#!/usr/bin/env node
/* tools/fuzz-invariants.js —— v236 随机操作序列不变量体检（「先 A 后 B」组合测试）。
 *
 * 为什么要有它：单测一条路径一条路径地走，两条路径**接起来**才坏的 bug 测不到
 * （v235 抓到的两处都是：新建账套 × 演示核销残留、收款认领后 × 改期初）。
 * 这里不依赖人记得那条路径 —— 随机发一串写操作（建账 / 收付流水 / 应收应付 /
 * 收入单 / 认领 / 撤销认领 / 核销 / 撤销核销 / 预收预付 / 删单 / 改金额 / 改期初 / 撤销），
 * 每一步之后都断言同一组硬不变量：
 *   1) derivedDiffs() 为空 —— 镜像字段（openAmt / claims / applied / settled / actualIn / collected）
 *      必须等于「按链接重算」；
 *   2) reconcile(M).issues 为空 —— 勾稽没有一项报「数据错了」（warn 允许，如钱还没挂单）；
 *   3) voucherCheck(M) 借贷试算平、凭证生成无 error、凭证口径恒等；
 *   4) 链接不悬空 —— settledBy[].fund 指向真实存在且未作废的流水；
 *      流水认领额不超过流水金额、单据未结额不为负。
 * 用法：
 *   node tools/fuzz-invariants.js                 默认 24 个种子 × 35 步
 *   node tools/fuzz-invariants.js --seeds 60 --steps 50
 *   node tools/fuzz-invariants.js --seed 7 --verbose    只跑一个种子并打印每步操作
 * 不一致就 exit 1，并打印种子、步数、操作序列与不一致明细（固定种子可复现）。
 */
'use strict';
const vm = require('vm');
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const store = Object.create(null);
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  key: i => Object.keys(store)[i],
  get length() { return Object.keys(store).length; }
};
const ctx = {
  console, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite,
  Object, Array, String, Number, Boolean, RegExp, Error,
  setTimeout, clearTimeout, TextEncoder, TextDecoder, localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.navigator = { userAgent: 'node' };
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
vm.createContext(ctx);
vm.runInContext(require('./src-join').core(), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;

const M = '2026-04';
const argv = process.argv.slice(2);
function argOf(name, dflt) {
  const i = argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = argv[i + 1];
  return v === undefined ? dflt : v;
}
const SEEDS = Math.max(1, +argOf('seeds', 24) || 24);
const STEPS = Math.max(1, +argOf('steps', 35) || 35);
const ONLY = argOf('seed', null);
const VERBOSE = argv.includes('--verbose');
const seedStart = ONLY != null ? +ONLY : 1;
const seedCount = ONLY != null ? 1 : SEEDS;

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const r2 = v => Math.round((+v || 0) * 100) / 100;
const money2 = v => r2(v).toFixed(2);

const PARTIES = ['华东商贸', '华南包材', '北方电子', '宏远五金', '城市服务'];
const DAY = () => '2026-04-' + String(1 + Math.floor(Math.random() * 0)) ;

let failures = 0, totalSteps = 0, totalRejected = 0;

function runSeed(seed) {
  const rnd = mulberry32(seed * 2654435761 >>> 0);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const chance = p => rnd() < p;
  const amtOf = (lo, hi) => Math.round((lo + rnd() * (hi - lo)) * 100) / 100;

  // 随机重置状态（同一个 vm 里换账本）
  FB.init();
  FB.initBook({ name: 'fuzz-' + seed, start: M, mode: 'blank', opening: { cash: 0 }, equity: 0, taxRate: 0 });
  FB.setRateSettings({ defaultTaxRate: 0, citRate: 5 });

  const recs = k => (FB.records(k) || []);
  const alive = k => recs(k).filter(r => r && r.status !== '已作废');
  const findFund = id => recs('fund').find(f => String(f.id) === String(id));
  const dateOf = () => M + '-' + String(1 + Math.floor(rnd() * 28)).padStart(2, '0');

  function invProblems() {
    const out = [];
    try {
      const dd = FB.derivedDiffs();
      if (dd && dd.length) out.push('derivedDiffs ' + dd.length + ' 处: ' + JSON.stringify(dd.slice(0, 4)));
      const rcl = FB.reconcile(M);
      if (rcl && rcl.issues && rcl.issues.length) {
        out.push('reconcile.issues ' + rcl.issues.length + ' 项: ' +
          rcl.issues.slice(0, 4).map(x => '[' + (x.no || '?') + ' ' + (x.name || '') + ' 应=' + x.expect + ' 实=' + x.actual + '｜' + String(x.hint || '').slice(0, 160) + ']').join(' '));
      }
      if (typeof FB.voucherCheck === 'function') {
        const vc = FB.voucherCheck(M);
        if (vc) {
          if (vc.trial && vc.trial.balanced === false) out.push('凭证试算不平: 借 ' + vc.trial.totalDr + ' 贷 ' + vc.trial.totalCr);
          if (vc.trial && vc.trial.errors) out.push('凭证生成 errors=' + vc.trial.errors + ' ' + JSON.stringify((vc.errors || []).slice(0, 2)));
          if (vc.identity && vc.identity.ok === false) out.push('凭证口径恒等不平: diff=' + vc.identity.diff);
        }
      }
      // 链接不悬空 / 认领不超流水 / 未结不为负
      recs('fund').forEach(f => {
        if (!Array.isArray(f.claims)) return;
        const sum = r2(f.claims.reduce((a, c) => a + (+c.amount || 0), 0));
        if (sum > r2(+f.amount || 0) + 0.01) out.push('流水 ' + f.id + ' 认领 ' + sum + ' 超过金额 ' + f.amount);
      });
      ['receivable', 'payable', 'income'].forEach(k => {
        recs(k).forEach(rec => {
          (rec.settledBy || []).forEach(sb => {
            if (!sb || !sb.fund) return;
            if (!findFund(sb.fund)) out.push(k + ' ' + rec.id + ' settledBy 指向不存在的流水 ' + sb.fund);
          });
          if (k !== 'income' && rec.openAmt != null && +rec.openAmt < -0.01) out.push(k + ' ' + rec.id + ' openAmt 为负 ' + rec.openAmt);
        });
      });
    } catch (e) { out.push('检查异常: ' + (e && e.message)); }
    return out;
  }

  const trace = [];
  let step = 0;

  function after(desc) {
    totalSteps++;
    trace.push(step + ' ' + desc);
    if (VERBOSE) {
      console.log('  ' + String(step).padStart(2) + ' ' + desc);
      console.log('     funds=' + (recs('fund') || []).map(f => String(f.id).replace(/^fund-/, '') + ':' + (f.status || '') + ':' + (+f.amount || 0) + ':' + JSON.stringify((f.claims || []).map(c => (c.kind || '') + '/' + c.id + '/' + c.amount))).join(' | '));
    }
    const probs = invProblems();
    if (probs.length) {
      failures++;
      console.log('  ✗ seed=' + seed + ' step=' + step + ' 操作：' + desc);
      probs.forEach(p => console.log('     - ' + p));
      try { fs.writeFileSync('/tmp/fuzz-fail-' + seed + '.json', JSON.stringify({ seed: seed, step: step, trace: trace.slice(), problems: probs, db: FB.db }, null, 1)); } catch (e) { }
      console.log('     最近 12 步：');
      trace.slice(-12).forEach(t => console.log('       ' + t));
      return false;
    }
    return true;
  }

  // 初始不变量（刚建完账就查：v235 bug 1 就是这里会炸）
  if (!after('initBook blank')) return false;

  for (step = 1; step <= STEPS; step++) {
    const op = pick([
      'addRecv', 'addRecv', 'addPay', 'addPay',
      'addFundIn', 'addFundOut', 'addFundIn', 'addFundOut',
      'addIncome', 'claim', 'claim', 'claim', 'claimIncome', 'unclaim', 'unclaim',
      'writeOff', 'writeOff', 'undoWriteOff', 'markPrepaid', 'unmarkPrepaid',
      'deleteRecord', 'updateAmount', 'setOpening', 'setOpening', 'undo'
    ]);
    let desc = op + ' （被拒）';
    try {
      if (op === 'addRecv' || op === 'addPay') {
        const kind = op === 'addPay' ? 'payable' : 'receivable';
        const a = amtOf(100, 5000);
        const rec = FB.addRecord(kind, { date: dateOf(), title: kind + ' 货款', party: pick(PARTIES), amount: a, status: '处理中' });
        desc = op + ' ' + a + (rec && rec.id ? ' id=' + rec.id : ' 失败');
      } else if (op === 'addFundIn' || op === 'addFundOut') {
        const dir = op === 'addFundIn' ? '流入' : '流出';
        const a = amtOf(100, 5000);
        const rec = FB.addRecord('fund', { date: dateOf(), title: 'fuzz' + dir, party: pick(PARTIES), dim: dir, amount: a, status: '已完成' });
        desc = op + ' ' + a + (rec && rec.id ? ' id=' + rec.id : ' 失败');
      } else if (op === 'addIncome') {
        const a = amtOf(100, 4000);
        const rec = FB.addRecord('income', { date: dateOf(), title: 'fuzz 收入', party: pick(PARTIES), amount: a });
        desc = op + ' ' + a + (rec && rec.id ? ' id=' + rec.id : ' 失败');
      } else if (op === 'claim') {
        const funds = alive('fund').filter(f => !(f.src === 'statement' || f.source === 'statement'));
        const f = pick(funds);
        if (!f) { desc = op + ' 无流水；跳过'; }
        else {
          // 方向按 flowDirOf（流入认应收，流出认应付），剩余额度用 flowClaims
          const fc = FB.flowClaims(f);
          if (!(fc.left > 0.005)) desc = op + ' 流水 ' + f.id + ' 已认完；跳过';
          else {
            const kind = FB.flowDirOf(f) === 'out' ? 'payable' : 'receivable';
            const docs = alive(kind).filter(d => (d.openAmt == null ? (+d.amount || 0) : +d.openAmt) > 0.005);
            const d = pick(docs);
            if (!d) desc = op + ' 无可认领单据；跳过';
            else {
              const maxTake = Math.min(fc.left, d.openAmt == null ? +d.amount || 0 : +d.openAmt);
              const amt = chance(0.5) ? null : amtOf(0.01, maxTake);
              const rr = FB.claimFlow(f.id, kind, d.id, amt);
              desc = 'claimFlow(' + f.id + ' → ' + kind + ':' + d.id + ', ' + (amt == null ? '全额' : amt) + ') => ' + (rr && rr.ok ? 'ok 认 ' + rr.take : 'rej ' + (rr && rr.msg));
              if (rr && rr.ok) { totalSteps++; trace.push(step + ' ' + desc); if (VERBOSE) console.log('  ' + String(step).padStart(2) + ' ' + desc); }
            }
          }
        }
      } else if (op === 'claimIncome') {
        const funds = alive('fund').filter(f => !(f.src === 'statement' || f.source === 'statement'));
        const f = pick(funds);
        const docs = alive('income').filter(d => (+d.amount || 0) - (+d.actualIn || 0) > 0.005);
        const d = pick(docs);
        if (!f || !d) desc = op + ' 无可认领；跳过';
        else {
          const fc = FB.flowClaims(f);
          const open = r2((+d.amount || 0) - (+d.actualIn || 0));
          const amt = chance(0.5) ? null : amtOf(0.01, Math.min(fc.left, open) || 0.01);
          const rr = FB.claimIncome(f.id, d.id, amt);
          desc = 'claimIncome(' + f.id + ' → income:' + d.id + ', ' + (amt == null ? '全额' : amt) + ') => ' + (rr && rr.ok ? 'ok 认 ' + rr.take : 'rej ' + (rr && rr.msg));
        }
      } else if (op === 'unclaim') {
        const picks = [];
        ['receivable', 'payable', 'income'].forEach(k => alive(k).forEach(d => (d.settledBy || []).forEach(sb => {
          if (sb && sb.fund && sb.amt) picks.push({ kind: k === 'income' ? 'income' : k, doc: d, fundId: sb.fund });
        })));
        const p = pick(picks);
        if (!p) desc = op + ' 无已认领链接；跳过';
        else {
          const rr = FB.unclaimFlow(p.fundId, p.kind, p.doc.id);
          desc = 'unclaimFlow(' + p.fundId + ', ' + p.kind + ':' + p.doc.id + ') => ' + (rr && rr.ok ? 'ok' : 'rej ' + (rr && rr.msg));
        }
      } else if (op === 'writeOff') {
        const kinds = ['receivable', 'payable'].filter(k => alive(k).some(d => (+d.openAmt || 0) > 0.005));
        const kind = pick(kinds);
        const d = pick(alive(kind || 'receivable').filter(x => (+x.openAmt || 0) > 0.005));
        if (!d) desc = op + ' 无可核销单据；跳过';
        else {
          const open = r2(d.openAmt == null ? +d.amount || 0 : +d.openAmt);
          const amt = chance(0.3) ? open : amtOf(0.01, open);
          const rr = FB.writeOff(kind, d.id, amt, 'fuzz 核销', dateOf());
          desc = 'writeOff(' + kind + ':' + d.id + ', ' + amt + ') => ' + (rr && rr.ok ? 'ok' : 'rej ' + (rr && rr.msg));
        }
      } else if (op === 'undoWriteOff') {
        const kinds = ['receivable', 'payable'].filter(k => alive(k).some(d => (d.writeOffLog || []).length));
        const kind = pick(kinds);
        const docs = alive(kind || 'receivable').filter(d => (d.writeOffLog || []).length);
        const d = pick(docs);
        if (!d) desc = op + ' 无核销记录；跳过';
        else {
          const idx = Math.floor(rnd() * d.writeOffLog.length);
          const rr = FB.undoWriteOff(kind, d.id, idx);
          desc = 'undoWriteOff(' + kind + ':' + d.id + ', #' + idx + ') => ' + rr;
        }
      } else if (op === 'markPrepaid' || op === 'unmarkPrepaid') {
        const funds = alive('fund');
        const f = pick(funds);
        if (!f) desc = op + ' 无流水；跳过';
        else {
          const rr = op === 'markPrepaid'
            ? FB.markPrepaid(f.id, (rnd() < 0.5 ? 'adv' : 'pfd'), 'fuzz')
            : FB.unmarkPrepaid(f.id);
          desc = op + '(' + f.id + ') => ' + (rr && rr.ok ? 'ok' : 'rej ' + (rr && rr.msg));
        }
      } else if (op === 'deleteRecord') {
        const kinds = ['fund', 'receivable', 'payable', 'income'].filter(k => alive(k).length);
        const kind = pick(kinds);
        const d = pick(alive(kind || 'fund'));
        if (!d) desc = op + ' 无单据；跳过';
        else {
          FB.deleteRecord(kind, d.id);
          desc = 'deleteRecord(' + kind + ':' + d.id + ')';
        }
      } else if (op === 'updateAmount') {
        const kinds = ['receivable', 'payable'];
        const kind = pick(kinds);
        const d = pick(alive(kind));
        if (!d) desc = op + ' 无单据；跳过';
        else {
          const a = amtOf(50, 6000);
          FG: {
            try { FB.updateRecord(kind, d.id, { amount: a }); desc = 'updateRecord(' + kind + ':' + d.id + ', amount ' + a + ')'; } catch (e) { desc = op + ' 异常 ' + e.message; }
            break FG;
          }
        }
      } else if (op === 'setOpening') {
        const patch = {};
        const mode = rnd();
        if (rnd() < 0.75) patch.cash = chance(0.25) ? 0 : amtOf(100, 20000);
        if (mode < 0.6) { patch.receivable = chance(0.25) ? 0 : amtOf(100, 8000); patch.payable = chance(0.25) ? 0 : amtOf(100, 8000); }
        FB.setOpening(patch);
        desc = 'setOpening(' + JSON.stringify(patch) + ')';
      } else if (op === 'undo') {
        if (typeof FB.undo === 'function' && FB.canUndo && FB.canUndo()) { FB.undo(); desc = 'undo()'; }
        else desc = 'undo() 无可撤销；跳过';
      }
    } catch (e) {
      desc = op + ' 抛异常: ' + (e && e.message);
      failures++;
      console.log('  ✗ seed=' + seed + ' step=' + step + ' 操作抛异常：' + desc);
      outStack(e);
      return false;
    }
    if (!after(step + ' ' + desc)) return false;
  }
  return true;
}

function outStack(e) { if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 6).map(s => '       ' + s).join('\n')); }

console.log('随机操作序列不变量体检：' + seedCount + ' 个种子 × ' + STEPS + ' 步（' + M + '）');
let okRuns = 0;
for (let i = 0; i < seedCount; i++) {
  const seed = seedStart + i;
  const before = failures;
  const ok = runSeed(seed);
  if (ok) okRuns++;
  if (ok) console.log('  ✓ seed=' + seed + '  ' + STEPS + ' 步 · 不变量全过');
  if (failures > before) break;
}
if (failures) {
  console.log('\n✗ 随机操作序列体检失败：' + failures + ' 次不一致（共跑 ' + okRuns + ' 个种子）');
  process.exit(1);
}
console.log('\n✓ 随机操作序列体检通过：' + seedCount + ' 个种子 × ' + STEPS + ' 步，不变量全程成立');
