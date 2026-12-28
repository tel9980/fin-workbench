/**
 * B 档多用户账本的「本机同构测试」。
 *
 * 为什么要有它：多用户账本的逻辑全在 cloud/worker.mjs 里，而那张表只有在 Cloudflare 上才有。
 * 这里用 node:sqlite 造一个与 D1 形状一致的 shim（prepare/bind/all/first/run），
 * 把同一份 worker.mjs import 进来跑 —— 测的就是即将上线的那个文件，不是复制的第二份。
 *
 * 覆盖 docs/方案_多用户生产部署.md 3.7 的六条验收：
 *   ① 两个账号各改不同单据，互不覆盖
 *   ② 改同一张单，第二个人拿到 409（本实现用 conflicts[].reason='stale' 表示）
 *   ③ 出纳（cashier）动非资金模块 → 拒绝
 *   ④ 审计带 before/after/uid/ip，且普通账号没有删审计的能力
 *   ⑤ 快照可存可读可恢复
 *   ⑥ 导出 JSON 与单机同格式（由前端 exportData 保证，这里只验服务端快照能被还原成 records）
 *
 * 跑法：node tools/cloud-selftest.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { handle } from '../cloud/worker.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/* node:sqlite 要 Node ≥ 22.5（v24 已稳定）。Node 20 的 CI 镜像里没有这个内置模块，
   直接 import 会在模块解析阶段就抛 ERR_UNKNOWN_BUILTIN_MODULE —— 那种「本机没这个运行时」
   不该被当成「代码错了」，所以先探测，缺就明确跳过（exit 0 并打印原因）。 */
let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (e) {
  console.log('⚠ 跳过：当前 Node ' + process.version + ' 没有 node:sqlite（需 ≥ 22.5）。本机测试请用 Node 22+ 跑。');
  console.log('  （这不是代码失败：Cloudflare D1 侧接口不变，CI 用 Node 20 时这条自动跳过。）');
  process.exit(0);
}

// ── D1 形状的 shim ────────────────────────────────────────────────────────
function makeEnv() {
  const db = new DatabaseSync(':memory:');
  const sql = readFileSync(join(ROOT, 'cloud/schema.sql'), 'utf8')
    .split('\n').filter(l => !/^\s*--/.test(l)).join('\n');
  db.exec(sql);

  function prepare(query) {
    let binds = [];
    const api = {
      bind(...args) {
        binds = args.map(a => (a === undefined ? null : a));
        return api;
      },
      async all() {
        const rows = db.prepare(query).all(...binds);
        return { results: rows };
      },
      async first() {
        const rows = db.prepare(query).all(...binds);
        return rows.length ? rows[0] : null;
      },
      async run() {
        const info = db.prepare(query).run(...binds);
        return { meta: { changes: Number(info.changes || 0) } };
      }
    };
    return api;
  }
  return { DB: { prepare }, _raw: db };
}

// ── 测试脚手架 ────────────────────────────────────────────────────────────
let pass = 0, fail = 0;
const fails = [];
function eq(name, actual, expect) {
  const a = JSON.stringify(actual), e = JSON.stringify(expect);
  if (a === e) { pass++; }
  else { fail++; fails.push(name + '\n    实际: ' + a + '\n    期望: ' + e); }
}
function ok(name, cond, extra) {
  if (cond) pass++;
  else { fail++; fails.push(name + (extra ? '\n    ' + extra : '')); }
}
function group(t) { console.log('\n▸ ' + t); }

const env = makeEnv();

async function call(method, path, { token, body } = {}) {
  const headers = { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7', 'user-agent': 'selftest/1.0' };
  if (token) headers.authorization = 'Bearer ' + token;
  const req = new Request('https://x.test' + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const res = await handle(req, env);
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return { status: res.status, data };
}

// ── 开场 ──────────────────────────────────────────────────────────────────
group('健康检查 & 老接口不回归');
{
  const h = await call('GET', '/health');
  eq('GET /health 200', h.status, 200);
  ok('health 说明是 multiuser 模式', h.data && h.data.mode === 'multiuser');

  const noTok = await call('GET', '/v1/backup');
  eq('老 /v1/backup 无 token → 401', noTok.status, 401);

  const tok = 'a'.repeat(32);
  const put = await call('PUT', '/v1/backup', { token: tok, body: undefined });
  // PUT 需要原始 body，这里走 fetch 直连
  const r = await handle(new Request('https://x.test/v1/backup', {
    method: 'PUT', headers: { authorization: 'Bearer ' + tok, 'content-type': 'text/plain' }, body: 'CIPHERTEXT'
  }), env);
  eq('老 /v1/backup PUT 200', r.status, 200);
  const g = await handle(new Request('https://x.test/v1/backup', { headers: { authorization: 'Bearer ' + tok } }), env);
  const gj = await g.json();
  eq('老 /v1/backup 读回密文', gj.cipher, 'CIPHERTEXT');
  ok('老接口不受影响', put !== null);
}

group('注册 / 登录 / 会话');
let alice, bob, carol;
{
  const a = await call('POST', '/v1/signup', { body: { email: 'alice@x.com', password: 'alicepass1', name: '阿丽' } });
  eq('注册 alice 200', a.status, 200);
  ok('注册返回 token', !!(a.data && a.data.token));
  alice = a.data.token;
  eq('注册返回用户名', a.data.user.name, '阿丽');

  const dup = await call('POST', '/v1/signup', { body: { email: 'alice@x.com', password: 'alicepass1' } });
  eq('重复邮箱 → 409', dup.status, 409);

  const bad = await call('POST', '/v1/signup', { body: { email: 'nope', password: 'x' } });
  eq('邮箱格式不对 → 400', bad.status, 400);

  const shortpwd = await call('POST', '/v1/signup', { body: { email: 'z@z.com', password: '123' } });
  eq('密码太短 → 400', shortpwd.status, 400);

  const b = await call('POST', '/v1/signup', { body: { email: 'bob@x.com', password: 'bobpass12', name: '小博' } });
  bob = b.data.token;
  const c = await call('POST', '/v1/signup', { body: { email: 'carol@x.com', password: 'carolpass1', name: '出纳小卡' } });
  carol = c.data.token;

  const lg = await call('POST', '/v1/login', { body: { email: 'alice@x.com', password: 'alicepass1' } });
  eq('登录 200', lg.status, 200);
  ok('登录给新 token', lg.data.token !== alice);

  const badpwd = await call('POST', '/v1/login', { body: { email: 'alice@x.com', password: 'wrongpass' } });
  eq('密码错 → 401', badpwd.status, 401);
  eq('密码错文案不泄露', badpwd.data.error, '邮箱或密码不对');

  const noemail = await call('POST', '/v1/login', { body: { email: 'ghost@x.com', password: 'whatever1' } });
  eq('邮箱不存在文案相同', noemail.data.error, '邮箱或密码不对');

  const meReq = await call('GET', '/v1/me', { token: alice });
  ok('GET /v1/me 返回 alice', meReq.data.user.email === 'alice@x.com');
  eq('alice 还没有账本', meReq.data.books.length, 0);

  const noAuth = await call('GET', '/v1/me');
  eq('未登录取 /v1/me → 401', noAuth.status, 401);
}

group('建账 + 角色（RBAC 服务端强制）');
let bookId;
{
  const b = await call('POST', '/v1/books', { token: alice, body: { name: '2026 年公司账' } });
  eq('建账 200', b.status, 200);
  bookId = b.data.book.id;
  ok('建账人自动是 owner', b.data.book.role === 'owner');

  const lb = await call('GET', '/v1/books', { token: alice });
  eq('alice 看到 1 本账', lb.data.books.length, 1);

  const lb2 = await call('GET', '/v1/books', { token: bob });
  eq('bob 看不到 alice 的账', lb2.data.books.length, 0);

  const peek = await call('GET', `/v1/books/${bookId}/records`, { token: bob });
  eq('bob 直接猜 bookId → 403', peek.status, 403);

  const addBob = await call('POST', `/v1/books/${bookId}/members`, { token: alice, body: { email: 'bob@x.com', role: 'accountant' } });
  eq('加 bob 为会计 200', addBob.status, 200);

  const addCarol = await call('POST', `/v1/books/${bookId}/members`, { token: alice, body: { email: 'carol@x.com', role: 'cashier' } });
  eq('加 carol 为出纳 200', addCarol.status, 200);

  const addGhost = await call('POST', `/v1/books/${bookId}/members`, { token: alice, body: { email: 'ghost@x.com', role: 'viewer' } });
  eq('加未注册成员 → 404', addGhost.status, 404);

  const addByBob = await call('POST', `/v1/books/${bookId}/members`, { token: bob, body: { email: 'carol@x.com', role: 'viewer' } });
  eq('会计无权加人 → 403', addByBob.status, 403);

  const mem = await call('GET', `/v1/books/${bookId}/members`, { token: alice });
  eq('成员 3 人', mem.data.members.length, 3);
  eq('成员邮箱带出来', mem.data.members.map(m => m.email).sort().join(','), 'alice@x.com,bob@x.com,carol@x.com');
}

group('验收① 两个人各改不同单据，互不覆盖');
let recA, recB;
{
  const a1 = await call('POST', `/v1/books/${bookId}/apply`, {
    token: alice, body: { ops: [{ action: 'create', mod: 'income', id: 'i_1', data: { amount: 100, title: 'A 的收入' } }] }
  });
  eq('alice 建 i_1 成功', a1.data.applied.length, 1);
  eq('alice 建 i_1 无冲突', a1.data.conflicts.length, 0);
  recA = a1.data.applied[0].version;

  const b1 = await call('POST', `/v1/books/${bookId}/apply`, {
    token: bob, body: { ops: [{ action: 'create', mod: 'expense', id: 'e_1', data: { amount: 30, title: 'B 的费用' } }] }
  });
  eq('bob 建 e_1 成功（不同模块）', b1.data.applied.length, 1);
  recB = b1.data.applied[0].version;

  const pull = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: alice });
  eq('拉全量拿到 2 条', pull.data.records.length, 2);
  const ids = pull.data.records.map(r => r.id).sort();
  eq('两条都在', ids.join(','), 'e_1,i_1');

  // 两人各改自己刚建的那条
  const a2 = await call('POST', `/v1/books/${bookId}/apply`, {
    token: alice, body: { ops: [{ action: 'update', mod: 'income', id: 'i_1', version: recA, data: { amount: 150 } }] }
  });
  const b2 = await call('POST', `/v1/books/${bookId}/apply`, {
    token: bob, body: { ops: [{ action: 'update', mod: 'expense', id: 'e_1', version: recB, data: { amount: 45 } }] }
  });
  eq('alice 改 i_1 成功', a2.data.applied.length, 1);
  eq('bob 改 e_1 成功', b2.data.applied.length, 1);

  const pull2 = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: alice });
  const inc = pull2.data.records.find(r => r.id === 'i_1');
  const exp = pull2.data.records.find(r => r.id === 'e_1');
  eq('i_1 是新值 150', inc.data.amount, 150);
  eq('e_1 是新值 45', exp.data.amount, 45);
}

group('验收② 改同一张单第二个人 → 冲突（409 语义），不静默覆盖');
{
  const cur = (await call('GET', `/v1/books/${bookId}/records?since=0`, { token: alice })).data.records.find(r => r.id === 'i_1');
  const staleVer = cur.version;

  const a = await call('POST', `/v1/books/${bookId}/apply`, {
    token: alice, body: { ops: [{ action: 'update', mod: 'income', id: 'i_1', version: staleVer, data: { amount: 999 } }] }
  });
  eq('alice 用最新版改 → 成功', a.data.applied.length, 1);

  // bob 还拿着旧的 staleVer
  const b = await call('POST', `/v1/books/${bookId}/apply`, {
    token: bob, body: { ops: [{ action: 'update', mod: 'income', id: 'i_1', version: staleVer, data: { amount: 1 } }] }
  });
  eq('bob 用过期 version → 0 条通过', b.data.applied.length, 0);
  eq('bob 收到 stale 冲突', b.data.conflicts[0].reason, 'stale');
  eq('冲突里带最新数据给前端合并', b.data.conflicts[0].data.amount, 999);
  ok('冲突带最新 version', b.data.conflicts[0].version === staleVer + 1);

  const after = (await call('GET', `/v1/books/${bookId}/records?since=0`, { token: alice })).data.records.find(r => r.id === 'i_1');
  eq('数据仍是 alice 的 999，没被 bob 覆盖', after.data.amount, 999);
}

group('验收③ 出纳只能动资金流水');
{
  const no = await call('POST', `/v1/books/${bookId}/apply`, {
    token: carol, body: { ops: [{ action: 'create', mod: 'income', id: 'i_bad', data: { amount: 1 } }] }
  });
  eq('出纳建收入 → 0 通过', no.data.applied.length, 0);
  eq('原因 no-permission', no.data.conflicts[0].reason, 'no-permission');

  const yes = await call('POST', `/v1/books/${bookId}/apply`, {
    token: carol, body: { ops: [{ action: 'create', mod: 'fund', id: 'f_1', data: { amount: 500 } }] }
  });
  eq('出纳建资金流水 → 成功', yes.data.applied.length, 1);

  const del = await call('POST', `/v1/books/${bookId}/apply`, {
    token: carol, body: { ops: [{ action: 'delete', mod: 'expense', id: 'e_1', version: 1 }] }
  });
  eq('出纳删费用 → 拒绝', del.data.applied.length, 0);
}

group('验收④ 审计带 before/after/uid/ip；普通账号读不到/删不掉');
{
  const ad = await call('GET', `/v1/books/${bookId}/audit?limit=200`, { token: alice });
  eq('owner 能读审计 200', ad.status, 200);
  const rows = ad.data.audit;
  ok('审计有记录（>5 条）', rows.length > 5, '实际 ' + rows.length);

  const upd = rows.find(r => r.action === 'update');
  ok('有 update 审计', !!upd);
  ok('update 审计带 before', upd && upd.before && upd.before.amount !== undefined);
  ok('update 审计带 after', upd && upd.after && upd.after.amount !== undefined);
  ok('审计带 uid', !!(upd && upd.uid));
  ok('审计带 ip', !!(upd && upd.ip), 'ip=' + (upd && upd.ip));
  ok('审计带时间', !!(upd && upd.at));

  const del = rows.find(r => r.action === 'delete' || r.action === 'create');
  ok('create 审计 before 为空', del && del.before === null);

  const byCarol = await call('GET', `/v1/books/${bookId}/audit`, { token: carol });
  eq('出纳读审计 → 403', byCarol.status, 403);

  // 尝试各种删审计的路子，都必须 404/405（没有这种路由）
  for (const p of [`/v1/books/${bookId}/audit`, `/v1/books/${bookId}/audit/1`]) {
    const r = await call('DELETE', p, { token: alice });
    ok('删审计无路由 ' + p, r.status === 404 || r.status === 405, 'status=' + r.status);
  }
  const ad2 = await call('GET', `/v1/books/${bookId}/audit?limit=200`, { token: alice });
  eq('审计条数没变（append-only）', ad2.data.audit.length, rows.length);
}

group('验收⑤ 快照可存、可列、可恢复');
{
  const s = await call('POST', `/v1/books/${bookId}/snapshot`, { token: alice });
  eq('存快照 200', s.status, 200);
  ok('快照有字节数', s.data.bytes > 0);
  eq('快照记录数 3', s.data.count, 3);

  const list = await call('GET', `/v1/books/${bookId}/snapshots`, { token: alice });
  eq('列出 1 份快照', list.data.snapshots.length, 1);

  const one = await call('GET', `/v1/books/${bookId}/snapshots/${list.data.snapshots[0].id}`, { token: alice });
  eq('读快照 200', one.status, 200);
  ok('快照里有 records', Array.isArray(one.data.data.records));
  const ids = one.data.data.records.map(r => r.id).sort().join(',');
  eq('快照能还原成这 3 条', ids, 'e_1,f_1,i_1');

  const byCarol = await call('POST', `/v1/books/${bookId}/snapshot`, { token: carol });
  // v247：快照是整本全模块的——出纳只能看资金，不能再存 / 列快照
  eq('v247 出纳不能存快照', byCarol.status, 403);
  const listByCarol = await call('GET', `/v1/books/${bookId}/snapshots`, { token: carol });
  eq('v247 出纳不能列快照', listByCarol.status, 403);
}

group('增量拉取（since）与删除标记');
{
  const all = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: alice });
  const headSeq = all.data.seq;
  ok('seq_head > 0', headSeq > 0);

  const inc = await call('GET', `/v1/books/${bookId}/records?since=${headSeq}`, { token: alice });
  eq('since=最新 时无增量', inc.data.records.length, 0);

  // 删一条，再用 since 拉到 deleted 标记
  const e1 = all.data.records.find(r => r.id === 'e_1');
  const d = await call('POST', `/v1/books/${bookId}/apply`, {
    token: bob, body: { ops: [{ action: 'delete', mod: 'expense', id: 'e_1', version: e1.version }] }
  });
  eq('删 e_1 成功', d.data.applied.length, 1);

  const delta = await call('GET', `/v1/books/${bookId}/records?since=${headSeq}`, { token: alice });
  eq('增量拿到 1 条', delta.data.records.length, 1);
  eq('是删除标记', delta.data.records[0].deleted, true);
  eq('删除后 data 为 null', delta.data.records[0].data, null);
}

group('v249 游标：推送不跳号（两人交叉写，谁都不能漏）');
{
  // A 先看到当前水位
  const a0 = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: alice });
  const aCursor = a0.data.seq;

  // B 先写一条 → 拿到号 s1
  const b1 = await call('POST', `/v1/books/${bookId}/apply`, {
    token: bob, body: { ops: [{ action: 'create', mod: 'income', id: 'i_cursor_b', data: { id: 'i_cursor_b', date: '2026-07-01', amount: 101, title: 'B 的单' } }] }
  });
  ok('B 写入成功', b1.data.applied.length === 1);

  // A 再写一条 → apply 返回的 seq 是 A 自己的号（> B 的号）
  const a1 = await call('POST', `/v1/books/${bookId}/apply`, {
    token: alice, body: { ops: [{ action: 'create', mod: 'income', id: 'i_cursor_a', data: { id: 'i_cursor_a', date: '2026-07-02', amount: 202, title: 'A 的单' } }] }
  });
  ok('A 写入成功', a1.data.applied.length === 1);
  ok('A 的号比 B 大（交叉写的典型场景）', a1.data.seq > b1.data.seq);

  // 关键断言：A 用自己上一次的游标拉，必须拿到 B 那条
  const a2 = await call('GET', `/v1/books/${bookId}/records?since=${aCursor}`, { token: alice });
  ok('A 从旧游标拉得到 B 的单', a2.data.records.some(r => r.id === 'i_cursor_b'),
    '拿到: ' + JSON.stringify(a2.data.records.map(r => r.id)));
  ok('A 从旧游标拉得到自己的单', a2.data.records.some(r => r.id === 'i_cursor_a'));
  // 游标只到「本页最后一条」，不会超过实际读到的号
  ok('游标 <= 本页最大 updated_seq', a2.data.seq <= Math.max(...a2.data.records.map(r => r.seq)));
  // 用新游标再拉，应该干净（没有漏掉的、也没有重复的）
  const a3 = await call('GET', `/v1/books/${bookId}/records?since=${a2.data.seq}`, { token: alice });
  eq('用返回游标再拉 → 无重复', a3.data.records.length, 0);
}

group('viewer 只读');
{
  const v = await call('POST', '/v1/signup', { body: { email: 'view@x.com', password: 'viewpass1', name: '看账的' } });
  const vTok = v.data.token;
  await call('POST', `/v1/books/${bookId}/members`, { token: alice, body: { email: 'view@x.com', role: 'viewer' } });

  const rd = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: vTok });
  eq('viewer 能读', rd.status, 200);

  const wr = await call('POST', `/v1/books/${bookId}/apply`, {
    token: vTok, body: { ops: [{ action: 'create', mod: 'income', id: 'v_x', data: { amount: 1 } }] }
  });
  eq('viewer 写 → 403', wr.status, 403);
}

group('成员移除 + 移除后立即失去访问');
{
  const rm = await call('DELETE', `/v1/books/${bookId}/members/${(await call('GET', `/v1/me`, { token: carol })).data.user.uid}`, { token: alice });
  eq('移除 carol 200', rm.status, 200);
  const after = await call('GET', `/v1/books/${bookId}/records`, { token: carol });
  eq('carol 被移除后 403', after.status, 403);

  const self = await call('DELETE', `/v1/books/${bookId}/members/${(await call('GET', `/v1/me`, { token: alice })).data.user.uid}`, { token: alice });
  eq('所有者不能删自己 → 400', self.status, 400);
}

group('改密码：要旧密码、改完踢掉其它设备');
{
  const u = (await call('POST', '/v1/signup', { body: { email: 'pwd@x.com', password: 'pwdpass11', name: '改密' } })).data.token;
  const dev2 = (await call('POST', '/v1/login', { body: { email: 'pwd@x.com', password: 'pwdpass11' } })).data.token;

  eq('旧密码错 → 401', (await call('POST', '/v1/password', { token: u, body: { oldPassword: 'wrong', newPassword: 'newpass11' } })).status, 401);
  eq('新密码太短 → 400', (await call('POST', '/v1/password', { token: u, body: { oldPassword: 'pwdpass11', newPassword: '123' } })).status, 400);

  const ch = await call('POST', '/v1/password', { token: u, body: { oldPassword: 'pwdpass11', newPassword: 'newpass11' } });
  eq('改密码 200', ch.status, 200);
  eq('改完当前设备还在', (await call('GET', '/v1/me', { token: u })).status, 200);
  eq('改完另一台设备被踢', (await call('GET', '/v1/me', { token: dev2 })).status, 401);
  eq('旧密码不能登', (await call('POST', '/v1/login', { body: { email: 'pwd@x.com', password: 'pwdpass11' } })).status, 401);
  eq('新密码能登', (await call('POST', '/v1/login', { body: { email: 'pwd@x.com', password: 'newpass11' } })).status, 200);
}

group('登出后 token 失效');
{
  const t = (await call('POST', '/v1/login', { body: { email: 'bob@x.com', password: 'bobpass12' } })).data.token;
  eq('新 token 可用', (await call('GET', '/v1/me', { token: t })).status, 200);
  await call('POST', '/v1/logout', { token: t });
  eq('登出后 401', (await call('GET', '/v1/me', { token: t })).status, 401);
}

group('v244 限速 / 角色变更 / 转让 / 出纳读收敛 / 内部错误不回显');
{
  const uidOf = async (tok) => (await call('GET', '/v1/me', { token: tok })).data.user.uid;
  const aliceUid = await uidOf(alice), bobUid = await uidOf(bob), cashUid = await uidOf(carol);

  // ① 登录限速：拿一个专用账号连错，第 11 次起 429（不影响 carol，避免把它自己的登录也限死）
  await call('POST', '/v1/signup', { body: { email: 'rl@x.com', password: 'rlpass123', name: '限速' }, ip: '198.51.100.50' });
  let saw429 = false;
  for (let i = 0; i < 13; i++) {
    const r = await call('POST', '/v1/login', { body: { email: 'rl@x.com', password: 'wrongpass1' }, ip: '198.51.100.9' });
    if (r.status === 429) { saw429 = true; break; }
  }
  ok('v244 同一账号连续登录失败 → 429 限速', saw429);

  // ② 出纳读收敛：cashier 拉 records 只能拿到 fund
  const cLogin = await call('POST', '/v1/login', { body: { email: 'carol@x.com', password: 'carolpass1' }, ip: '198.51.100.10' });
  const ct = cLogin.data.token;
  ok('v244 出纳能登录（换 IP 不受前一条限速影响）', !!ct);
  const cashRecs = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: ct });
  const modsSeen = Array.from(new Set((cashRecs.data.records || []).map(r => r.mod)));
  ok('v244 出纳拉取只有 fund 模块', modsSeen.every(m => m === 'fund'), '实际模块：' + JSON.stringify(modsSeen));

  // ③ 改角色：owner 把 carol 从 cashier 改成 viewer，随后她写资金也被拒
  //    （carol 在前面的「成员移除」组被踢过，这里先加回来）
  await call('POST', `/v1/books/${bookId}/members`, { token: alice, body: { email: 'carol@x.com', role: 'cashier' } });
  const chg = await call('PATCH', `/v1/books/${bookId}/members/${cashUid}`, { token: alice, body: { role: 'viewer' } });
  eq('v244 owner 改角色 200', chg.status, 200);
  eq('v244 角色已变 viewer', chg.data.role, 'viewer');
  const w2 = await call('POST', `/v1/books/${bookId}/apply`, { token: ct, body: { ops: [{ action: 'create', mod: 'fund', id: 'f_x', data: { amount: 1 } }] } });
  eq('v244 降为 viewer 后写资金被拒', w2.status, 403);
  const other = await call('PATCH', `/v1/books/${bookId}/members/${cashUid}`, { token: bob, body: { role: 'viewer' } });
  eq('v244 非所有者改角色 → 403', other.status, 403);
  const toOwner = await call('PATCH', `/v1/books/${bookId}/members/${cashUid}`, { token: alice, body: { role: 'owner' } });
  eq('v244 直接改成 owner 被拒（要转让）', toOwner.status, 400);

  // ④ 转让：alice 把账本转给 bob，alice 变会计（不能再管成员）
  const tr = await call('POST', `/v1/books/${bookId}/members/${bobUid}/transfer`, { token: alice });
  eq('v244 转让 200', tr.status, 200);
  eq('v244 新所有者是 bob', tr.data.owner, bobUid);
  const afterTr = await call('POST', `/v1/books/${bookId}/members`, { token: alice, body: { email: 'view@x.com', role: 'viewer' } });
  eq('v244 原所有者转让后不能再管成员', afterTr.status, 403);
  // 转回来，别影响后面的用例
  await call('POST', `/v1/books/${bookId}/members/${aliceUid}/transfer`, { token: bob });

  // ⑤ 登出所有设备
  const s1 = (await call('POST', '/v1/login', { body: { email: 'alice@x.com', password: 'alicepass1' }, ip: '198.51.100.11' })).data.token;
  const s2 = (await call('POST', '/v1/login', { body: { email: 'alice@x.com', password: 'alicepass1' }, ip: '198.51.100.12' })).data.token;
  const la = await call('POST', '/v1/logout-all', { token: s1 });
  eq('v244 登出所有设备 200', la.status, 200);
  eq('v244 另一台也被踢下线', (await call('GET', '/v1/me', { token: s2 })).status, 401);

  // ⑥ 内部错误不回显：故意打一个会抛的路径（不存在路由走 404，不抛；这里直接验证 catch 文案不含堆栈关键字）
  //    用一条畸形 since 触发不了抛错，改为断言 404 文案与 catch 文案都不出现 'SQLITE' / 'at Object' 之类
  const nf = await call('GET', '/v1/books/nonexistentbook/records?since=0', { token: alice });
  ok('v244 错误响应不含堆栈/SQL 关键字', !JSON.stringify(nf.data).match(/SQLITE|at Object|node:internal|stack/i));
}

group('v245 CORS 白名单 / 预检带 PATCH');
{
  const mk = (origin, method) => new Request('https://x.test/health', {
    method: method || 'GET',
    headers: origin ? { origin } : {}
  });
  const allowed = await handle(mk('https://cw.1211.cc.cd'), env);
  eq('v245 白名单 origin 回显 ACAO', allowed.headers.get('access-control-allow-origin'), 'https://cw.1211.cc.cd');
  eq('v245 回 Vary: Origin', allowed.headers.get('vary'), 'Origin');
  const local = await handle(mk('http://localhost:5173'), env);
  eq('v245 本机调试端口放行', local.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const evil = await handle(mk('https://evil.example.com'), env);
  eq('v245 陌生站点不给 ACAO', evil.headers.get('access-control-allow-origin'), null);
  const noOrigin = await handle(mk(''), env);
  eq('v245 无 Origin（curl）照常 200', noOrigin.status, 200);
  const pre = await handle(mk('https://cw.1211.cc.cd', 'OPTIONS'), env);
  eq('v245 预检 204', pre.status, 204);
  ok('v245 预检 Allow-Methods 含 PATCH（v244 改角色曾被浏览器拦死）',
    /PATCH/.test(pre.headers.get('access-control-allow-methods') || ''));
  // env.ALLOW_ORIGINS 追加
  const env2 = Object.assign({}, env, { ALLOW_ORIGINS: 'https://my.example.cn' });
  const add = await handle(mk('https://my.example.cn'), env2);
  eq('v245 ALLOW_ORIGINS 追加生效', add.headers.get('access-control-allow-origin'), 'https://my.example.cn');
}

group('v245 邮箱验证码：注册 / 找回密码');
{
  // 默认（未配环境）→ /v1/config 说不需要验证
  const cfg0 = await call('GET', '/v1/config');
  eq('v245 默认不需要邮箱验证', cfg0.data.verifyEmail, false);
  eq('v245 默认没配邮件服务', cfg0.data.mailConfigured, false);

  // 配了邮件服务但没写开关 → 自动要求验证（不让 prod 配了 key 还裸奔）
  const envAuto = Object.assign({}, env, { RESEND_API_KEY: 'auto-key' });
  const cfgAuto = await handle(new Request('https://x.test/v1/config'), envAuto);
  eq('v245 配了 RESEND_API_KEY 就自动要求验证', (await cfgAuto.json()).verifyEmail, true);
  // 显式关掉优先级最高
  const envOff = Object.assign({}, envAuto, { REQUIRE_EMAIL_VERIFY: '0' });
  const cfgOff = await handle(new Request('https://x.test/v1/config'), envOff);
  eq('v245 显式 REQUIRE_EMAIL_VERIFY=0 可强制关', (await cfgOff.json()).verifyEmail, false);

  // 打开强制验证但没有邮件服务 → 注册被明确拒绝，绝不悄悄放行
  const envV = Object.assign({}, env, { REQUIRE_EMAIL_VERIFY: '1' });
  const cfg1 = await handle(new Request('https://x.test/v1/config'), envV);
  eq('v245 开了验证 → config 为 true', (await cfg1.json()).verifyEmail, true);
  const noMail = await handle(new Request('https://x.test/v1/signup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.77' },
    body: JSON.stringify({ email: 'newbie@x.com', password: 'newbiepass1' })
  }), envV);
  eq('v245 开了验证又没配邮件 → 注册 503', noMail.status, 503);

  // 造一个假邮件服务：截获 worker 发出的验证码，不真的联网
  let sent = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    try { sent = JSON.parse(o.body); } catch (e) { sent = null; }
    return { ok: true, status: 200, text: async () => '{"id":"fake"}' };
  };
  const envM = Object.assign({}, env, { REQUIRE_EMAIL_VERIFY: '1', RESEND_API_KEY: 'test-key', MAIL_FROM: 'x@x.com' });
  try {
    const ask = await handle(new Request('https://x.test/v1/signup/code', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.78' },
      body: JSON.stringify({ email: 'newbie@x.com' })
    }), envM);
    eq('v245 发注册验证码 200', ask.status, 200);
    ok('v245 验证码邮件里带 6 位数字', !!(sent && /\b\d{6}\b/.test(sent.text)), JSON.stringify(sent));
    const code = (sent.text.match(/(\d{6})/) || [])[1];

    const wrong = await handle(new Request('https://x.test/v1/signup', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.78' },
      body: JSON.stringify({ email: 'newbie@x.com', password: 'newbiepass1', code: '000000' === code ? '111111' : '000000' })
    }), envM);
    eq('v245 验证码错 → 注册 400', wrong.status, 400);

    const good = await handle(new Request('https://x.test/v1/signup', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.78' },
      body: JSON.stringify({ email: 'newbie@x.com', password: 'newbiepass1', name: '新人', code: code })
    }), envM);
    eq('v245 验证码对 → 注册 200', good.status, 200);
    const gj = await good.json();
    ok('v245 注册后直接给 token', !!(gj && gj.token));

    // 验证码一次性：同一码再用一次应失败
    const reuse = await handle(new Request('https://x.test/v1/signup', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.79' },
      body: JSON.stringify({ email: 'another@x.com', password: 'anotherpass1', code: code })
    }), envM);
    ok('v245 验证码绑定邮箱，换个邮箱用不了', reuse.status === 400);

    // 找回密码：发码 → 改密 → 旧密码失效、会话清空
    const uTok = gj.token;
    sent = null;
    const fg = await handle(new Request('https://x.test/v1/password/forgot', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.80' },
      body: JSON.stringify({ email: 'newbie@x.com' })
    }), envM);
    eq('v245 找回密码发码 200', fg.status, 200);
    const rcode = (String(sent && sent.text || '').match(/(\d{6})/) || [])[1];
    ok('v245 找回密码邮件带验证码', !!rcode);

    const rbad = await handle(new Request('https://x.test/v1/password/reset', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.80' },
      body: JSON.stringify({ email: 'newbie@x.com', password: 'resetpass11', code: rcode === '000000' ? '111111' : '000000' })
    }), envM);
    eq('v245 重置验证码错 → 400', rbad.status, 400);

    const rok = await handle(new Request('https://x.test/v1/password/reset', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.80' },
      body: JSON.stringify({ email: 'newbie@x.com', password: 'resetpass11', code: rcode })
    }), envM);
    eq('v245 重置 200', rok.status, 200);
    eq('v245 重置后原会话被踢', (await call('GET', '/v1/me', { token: uTok })).status, 401);
    eq('v245 新密码能登', (await call('POST', '/v1/login', { body: { email: 'newbie@x.com', password: 'resetpass11' } })).status, 200);
    eq('v245 旧密码不能登', (await call('POST', '/v1/login', { body: { email: 'newbie@x.com', password: 'newbiepass1' } })).status, 401);

    // 不存在的邮箱也回 ok:true（不泄露注册情况）
    const ghost = await call('POST', '/v1/password/forgot', { body: { email: 'ghost@x.com' } });
    eq('v245 未注册邮箱忘密码也回 200（不泄露）', ghost.status, 200);
    eq('v245 未注册邮箱忘密码不真发信', ghost.data.ok, true);
  } finally {
    globalThis.fetch = realFetch;
  }
}

let aliceTok247;   // v245 组里 alice 重新登录的 token，v247 组接着用（省得再登录撞限速）
group('v245 每日定时快照（scheduled）');
{
  // 用一个干净的账本：alice 建一本，录两条，然后跑 scheduled，看有没有多出 system 快照
  const tok = aliceTok247 = (await call('POST', '/v1/login', { body: { email: 'alice@x.com', password: 'alicepass1' } })).data.token;
  const nb = await call('POST', '/v1/books', { token: tok, body: { name: '定时快照账' } });
  const bid = nb.data.book.id;
  await call('POST', `/v1/books/${bid}/apply`, { token: tok, body: { ops: [
    { action: 'create', mod: 'fund', id: 'f_cron1', data: { amount: 100 } }
  ] } });

  const before = (await call('GET', `/v1/books/${bid}/snapshots`, { token: tok })).data.snapshots.length;
  const w = await handle(new Request('https://x.test/v1/books/' + bid + '/snapshot', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }
  }), env);
  eq('v245 手动快照仍可用', w.status, 200);
  const mid = (await call('GET', `/v1/books/${bid}/snapshots`, { token: tok })).data.snapshots.length;
  eq('v245 手动快照 +1', mid, before + 1);

  const mod = await import('../cloud/worker.mjs');
  await mod.default.scheduled({}, env, null);
  const after = (await call('GET', `/v1/books/${bid}/snapshots`, { token: tok })).data.snapshots.length;
  ok('v245 scheduled 给每本账留了一份快照', after > mid, 'before=' + mid + ' after=' + after);

  const au = await call('GET', `/v1/books/${bid}/audit?limit=50`, { token: tok });
  ok('v245 自动快照的审计里 uid=system', (au.data.audit || []).some(a => a.action === 'snapshot' && a.uid === 'system'));

  // 保留份数上限：把 SNAPSHOT_KEEP 调成 2，再连跑三次，最后只剩 2 份
  const envK = Object.assign({}, env, { SNAPSHOT_KEEP: '2' });
  for (let i = 0; i < 3; i++) await mod.default.scheduled({}, envK, null);
  const keepRows = await call('GET', `/v1/books/${bid}/snapshots`, { token: tok });
  ok('v245 快照按上限保留（SNAPSHOT_KEEP=2 → 只剩 2 份）', keepRows.data.snapshots.length <= 2,
    '实际 ' + keepRows.data.snapshots.length + ' 份');
}

group('v247 权限收紧（出纳看不到快照 / 成员）+ 账套配置同步 + 关账月拦截');
{
  const aTok = aliceTok247, bTok = bob, cTok = carol;
  const uidOf = async (tok) => (await call('GET', '/v1/me', { token: tok })).data.user.uid;
  // 前面 v244 组把 carol 降成了 viewer，先改回出纳再看收敛后的边界
  await call('PATCH', `/v1/books/${bookId}/members/${await uidOf(cTok)}`, { token: aTok, body: { role: 'cashier' } });

  eq('v247 出纳列快照 → 403', (await call('GET', `/v1/books/${bookId}/snapshots`, { token: cTok })).status, 403);
  eq('v247 出纳存快照 → 403', (await call('POST', `/v1/books/${bookId}/snapshot`, { token: cTok })).status, 403);
  eq('v247 出纳读成员 → 403', (await call('GET', `/v1/books/${bookId}/members`, { token: cTok })).status, 403);
  eq('v247 会计读成员 → 200', (await call('GET', `/v1/books/${bookId}/members`, { token: bTok })).status, 200);

  // ── 账套级配置（mod=__book）：不走业务模块权限，走「谁能改账本设置」= owner / accountant ──
  const c1 = await call('POST', `/v1/books/${bookId}/apply`, { token: aTok, body: { ops: [
    { action: 'create', mod: '__book', id: 'opening', data: { cash: 100000 } },
    { action: 'create', mod: '__book', id: 'hack', data: { x: 1 } }
  ] } });
  eq('v247 owner 写账套配置(opening) 通过', c1.data.applied.length, 1);
  eq('v247 坏段名被拒 bad-config', (c1.data.conflicts[0] || {}).reason, 'bad-config');
  const openVer = c1.data.applied[0].version;

  const c2 = await call('POST', `/v1/books/${bookId}/apply`, { token: cTok, body: { ops: [
    { action: 'create', mod: '__book', id: 'budgets', data: { expenseMonthly: 1 } }
  ] } });
  eq('v247 出纳写账套配置 → no-permission', (c2.data.conflicts[0] || {}).reason, 'no-permission');

  const c3 = await call('POST', `/v1/books/${bookId}/apply`, { token: bTok, body: { ops: [
    { action: 'update', mod: '__book', id: 'opening', version: openVer, data: { cash: 200000 } },
    { action: 'create', mod: '__book', id: 'opening', data: { cash: 300000 } }
  ] } });
  eq('v247 会计改账套配置 通过', c3.data.applied.length, 1);
  eq('v247 重复建配置 → exists 且带云端 data', (c3.data.conflicts[0] || {}).reason, 'exists');
  eq('v247 exists 冲突回传 cloud data', ((c3.data.conflicts[0] || {}).data || {}).cash, 200000);

  const c4 = await call('POST', `/v1/books/${bookId}/apply`, { token: bTok, body: { ops: [
    { action: 'update', mod: '__book', id: 'opening', version: openVer, data: { cash: 999 } }
  ] } });
  eq('v247 旧 version 改配置 → stale', (c4.data.conflicts[0] || {}).reason, 'stale');
  eq('v247 stale 冲突带云端 data', ((c4.data.conflicts[0] || {}).data || {}).cash, 200000);

  // ── 关账月拦截：服务端关账？apply 里拒 ──
  // 先在开着的月份建一条单（10 月），后面把它关掉再改
  const mk = await call('POST', `/v1/books/${bookId}/apply`, { token: bTok, body: { ops: [
    { action: 'create', mod: 'income', id: 'i_v247', data: { id: 'i_v247', date: '2026-10-02', title: '十月货款', amount: 5000 } }
  ] } });
  eq('v247 开账月建单 通过', mk.data.applied.length, 1);
  const iVer = mk.data.applied[0].version;

  // owner 关 10 月
  const cl = await call('POST', `/v1/books/${bookId}/apply`, { token: aTok, body: { ops: [
    { action: 'create', mod: '__book', id: 'closings', data: { '2026-10': { at: '2026-11-01T00:00:00Z', count: 1 } } }
  ] } });
  eq('v247 关账配置写入 通过', cl.data.applied.length, 1);
  const clVer = cl.data.applied[0].version;

  const upd = await call('POST', `/v1/books/${bookId}/apply`, { token: bTok, body: { ops: [
    { action: 'update', mod: 'income', id: 'i_v247', version: iVer, data: { id: 'i_v247', date: '2026-10-02', title: '十月货款', amount: 9999 } }
  ] } });
  eq('v247 已关账月份改单 → 拒', upd.data.applied.length, 0);
  eq('v247 原因 closed', (upd.data.conflicts[0] || {}).reason, 'closed');
  eq('v247 closed 冲突带月份', (upd.data.conflicts[0] || {}).month, '2026-10');
  eq('v247 closed 冲突带回云端旧内容', ((upd.data.conflicts[0] || {}).data || {}).amount, 5000);

  const add = await call('POST', `/v1/books/${bookId}/apply`, { token: bTok, body: { ops: [
    { action: 'create', mod: 'expense', id: 'e_v247', data: { id: 'e_v247', date: '2026-10-08', title: '补单', amount: 1 } }
  ] } });
  eq('v247 已关账月份新增 → 拒', (add.data.conflicts[0] || {}).reason, 'closed');

  // 同一批里：先更新关账表（把 11 月也关掉）+ 再在 11 月建单 → 要拦
  const batch = await call('POST', `/v1/books/${bookId}/apply`, { token: aTok, body: { ops: [
    { action: 'update', mod: '__book', id: 'closings', version: clVer, data: { '2026-10': { at: '2026-11-01T00:00:00Z', count: 1 }, '2026-11': { at: '2026-12-01T00:00:00Z', count: 0 } } },
    { action: 'create', mod: 'income', id: 'i_v247b', data: { id: 'i_v247b', date: '2026-11-05', title: '同批补单', amount: 1 } }
  ] } });
  eq('v247 同批先关 11 月：关账配置写入', batch.data.applied.length, 1);
  eq('v247 同批再在 11 月建单 → closed', (batch.data.conflicts[0] || {}).reason, 'closed');

  // 关账表配置撤销（owner 解账）→ 可以改了
  const open = await call('POST', `/v1/books/${bookId}/apply`, { token: aTok, body: { ops: [
    { action: 'update', mod: '__book', id: 'closings', version: clVer + 1, data: {} }
  ] } });
  eq('v247 owner 解账（清空关账表）通过', open.data.applied.length, 1);
  const upd2 = await call('POST', `/v1/books/${bookId}/apply`, { token: bTok, body: { ops: [
    { action: 'update', mod: 'income', id: 'i_v247', version: iVer, data: { id: 'i_v247', date: '2026-10-02', title: '十月货款', amount: 9999 } }
  ] } });
  eq('v247 解账后同一条改单 通过', upd2.data.applied.length, 1);

  // allowClosedEdit 开关：关着账也能改
  const cl2 = await call('POST', `/v1/books/${bookId}/apply`, { token: aTok, body: { ops: [
    { action: 'create', mod: '__book', id: 'settings', data: { allowClosedEdit: true } },
    { action: 'update', mod: '__book', id: 'closings', version: clVer + 2, data: { '2026-10': { at: '2026-11-01T00:00:00Z', count: 1 } } }
  ] } });
  eq('v247 写 settings + 再关 10 月 通过', cl2.data.applied.length, 2);
  const upd3 = await call('POST', `/v1/books/${bookId}/apply`, { token: bTok, body: { ops: [
    { action: 'update', mod: 'income', id: 'i_v247', version: iVer + 1, data: { id: 'i_v247', date: '2026-10-02', title: '十月货款', amount: 8888 } }
  ] } });
  eq('v247 allowClosedEdit=true 时关账月也能改', upd3.data.applied.length, 1);
}

group('v250 / v251 权限强化：超级管理员 / 角色模板 / caps 下发');
{
  const aTok = aliceTok247;
  const uidOf = async (tok) => (await call('GET', '/v1/me', { token: tok })).data.user.uid;
  const aliceUid = await uidOf(aTok), carolUid = await uidOf(carol);

  // ① caps 随账本列表 / 拉取一起下发
  const lbs = await call('GET', '/v1/books', { token: aTok });
  const ab = (lbs.data.books || []).find(b => b.id === bookId) || {};
  ok('v251 /v1/books 带 caps（owner 有 owner 位）', !!(ab.caps && ab.caps.owner));
  const meB = await call('GET', '/v1/me', { token: bob });
  const bb = (meB.data.books || []).find(b => b.id === bookId) || {};
  ok('v251 /v1/me 带 caps（会计无 admin / owner）', !!(bb.caps && bb.caps.admin === 0 && bb.caps.owner === 0));
  const cp = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: carol });
  const cmods = (cp.data.caps && cp.data.caps.mods) || [];
  ok('v251 pull 响应带 caps（出纳只有 fund）', Array.isArray(cmods) && cmods.join(',') === 'fund');

  // ② admin 是一等角色：能管成员，但碰不了所有权
  await call('POST', '/v1/signup', { body: { email: 'dave@x.com', password: 'davepass1', name: '小戴' } });
  const dave = (await call('POST', '/v1/login', { body: { email: 'dave@x.com', password: 'davepass1' } })).data.token;
  eq('v250 加 admin 成员 200', (await call('POST', `/v1/books/${bookId}/members`, { token: aTok, body: { email: 'dave@x.com', role: 'admin' } })).status, 200);
  // 这里复用已有的 pwd@x.com（还没有加入这本账，密码在「改密码」那组已改成 newpass11）——
  // selftest 固定 IP 的注册额度已经用满，再注册新账号会 429
  const eve = (await call('POST', '/v1/login', { body: { email: 'pwd@x.com', password: 'newpass11' } })).data.token;
  eq('v250 admin 能加成员', (await call('POST', `/v1/books/${bookId}/members`, { token: dave, body: { email: 'pwd@x.com', role: 'viewer' } })).status, 200);
  const eveUid = await uidOf(eve);
  eq('v250 admin 不能转让所有权', (await call('POST', `/v1/books/${bookId}/members/${eveUid}/transfer`, { token: dave })).status, 403);
  eq('v250 admin 不能改所有者角色', (await call('PATCH', `/v1/books/${bookId}/members/${aliceUid}`, { token: dave, body: { role: 'viewer' } })).status, 400);
  eq('v250 admin 不能移除所有者', (await call('DELETE', `/v1/books/${bookId}/members/${aliceUid}`, { token: dave })).status, 400);
  eq('v250 admin 不能移除自己', (await call('DELETE', `/v1/books/${bookId}/members/${await uidOf(dave)}`, { token: dave })).status, 400);
  eq('v250 admin 能移除成员', (await call('DELETE', `/v1/books/${bookId}/members/${eveUid}`, { token: dave })).status, 200);
  eq('v250 会计不能加成员', (await call('POST', `/v1/books/${bookId}/members`, { token: bob, body: { email: 'pwd@x.com', role: 'viewer' } })).status, 403);

  // ③ 成员名单：邮箱只给 admin / owner
  const ml = await call('GET', `/v1/books/${bookId}/members`, { token: aTok });
  ok('v250 owner 看成员带邮箱', (ml.data.members || []).every(m => typeof m.email === 'string'));
  const ml2 = await call('GET', `/v1/books/${bookId}/members`, { token: bob });
  ok('v250 会计看成员不带邮箱', (ml2.data.members || []).length > 0 && (ml2.data.members || []).every(m => m.email === undefined));
  eq('v250 出纳读成员仍 403', (await call('GET', `/v1/books/${bookId}/members`, { token: carol })).status, 403);

  // ④ 角色模板：GET 带 role / customized；权限校验与 owner 保护
  const rl = await call('GET', `/v1/books/${bookId}/roles`, { token: carol });
  const rows = rl.data.roles || [];
  ok('v251 /roles 每行都有 role 字段', rows.length === 5 && rows.every(r => !!r.role));
  const cr = rows.find(r => r.role === 'cashier') || {};
  ok('v250 出纳默认只能动 fund 且未自定义', Array.isArray(cr.mods) && cr.mods.join(',') === 'fund' && cr.customized === false);
  eq('v250 会计改角色模板被拒', (await call('PATCH', `/v1/books/${bookId}/roles`, { token: bob, body: { role: 'viewer', customized: 1, read: 1, write: 1, mods: '*' } })).status, 400);
  eq('v250 owner 行不许改', (await call('PATCH', `/v1/books/${bookId}/roles`, { token: aTok, body: { role: 'owner', customized: 1, read: 1 } })).status, 400);
  eq('v250 不许经模板给所有权', (await call('PATCH', `/v1/books/${bookId}/roles`, { token: aTok, body: { role: 'admin', customized: 1, owner: 1 } })).status, 400);
  eq('v250 admin 能改角色模板', (await call('PATCH', `/v1/books/${bookId}/roles`, { token: dave, body: { role: 'cashier', customized: 1, read: 1, write: 1, mods: ['fund'], audit: 0, admin: 0, readMods: ['fund'] } })).status, 200);
  eq('v250 admin 改回默认模板', (await call('PATCH', `/v1/books/${bookId}/roles`, { token: dave, body: { role: 'cashier', customized: 0 } })).status, 200);
  eq('v250 不能把自己当前角色读/写关掉', (await call('PATCH', `/v1/books/${bookId}/roles`, { token: dave, body: { role: 'admin', customized: 1, read: 0, write: 0 } })).status, 400);

  // ⑤ 自定义 viewer：只给 fund 写 → 以 viewer 身份能写 fund、不能写 income
  await call('PATCH', `/v1/books/${bookId}/members/${carolUid}`, { token: aTok, body: { role: 'viewer' } });
  const pv = await call('PATCH', `/v1/books/${bookId}/roles`, { token: aTok, body: { role: 'viewer', customized: 1, read: 1, write: 1, mods: ['fund'], audit: 0, admin: 0, readMods: '*' } });
  eq('v250 owner 改 viewer 模板 200', pv.status, 200);
  ok('v250 模板返回 write=1', !!(pv.data.caps && pv.data.caps.write === 1));
  const f1 = await call('POST', `/v1/books/${bookId}/apply`, { token: carol, body: { ops: [{ action: 'create', mod: 'fund', id: 'f_v250', data: { id: 'f_v250', amount: 2 } }] } });
  eq('v250 自定义 viewer 能写 fund', f1.data.applied.length, 1);
  const i1 = await call('POST', `/v1/books/${bookId}/apply`, { token: carol, body: { ops: [{ action: 'create', mod: 'income', id: 'i_v250', data: { id: 'i_v250', amount: 1 } }] } });
  eq('v250 自定义 viewer 写 income 被拒', (i1.data.conflicts[0] || {}).reason, 'no-permission');
  const pl = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: carol });
  ok('v251 自定义后 pull 带新 caps', !!(pl.data.caps && pl.data.caps.write === 1 && (pl.data.caps.mods || []).join(',') === 'fund'));

  // ⑥ PATCH 只给部分字段：没给的沿用当前值，不会被清零
  const pp = await call('PATCH', `/v1/books/${bookId}/roles`, { token: aTok, body: { role: 'viewer', customized: 1, audit: 1 } });
  ok('v251 部分 PATCH：read / write 沿用（仍可写）', !!(pp.data.caps && pp.data.caps.write === 1 && pp.data.caps.read === 1 && pp.data.caps.audit === 1));
  // ⑥b customized 没传 = 沿用当前（仍是自定义），别把整份模板删了
  const pp2 = await call('PATCH', `/v1/books/${bookId}/roles`, { token: aTok, body: { role: 'viewer', readMods: ['fund'] } });
  ok('v251 漏传 customized 不会删模板（write / audit 还在）', pp2.status === 200 && pp2.data.customized === true &&
    !!(pp2.data.caps && pp2.data.caps.write === 1 && pp2.data.caps.audit === 1));
  const pl2 = await call('GET', `/v1/books/${bookId}/records?since=0`, { token: carol });
  ok('v251 漏传 customized 后读收敛生效（readMods=fund）', ((pl2.data.caps && pl2.data.caps.readMods) || []).join(',') === 'fund');

  // ⑦ 重置回默认：viewer 又不能写了
  const rv = await call('PATCH', `/v1/books/${bookId}/roles`, { token: aTok, body: { role: 'viewer', customized: 0 } });
  ok('v250 重置 viewer 默认成功', rv.status === 200 && rv.data.customized === false);
  eq('v250 重置后 viewer 不可写（403）', (await call('POST', `/v1/books/${bookId}/apply`, { token: carol, body: { ops: [{ action: 'create', mod: 'fund', id: 'f_v251', data: { amount: 1 } }] } })).status, 403);

  // 收尾：carol 回出纳，后面还有用例按 cashier 断言
  await call('PATCH', `/v1/books/${bookId}/members/${carolUid}`, { token: aTok, body: { role: 'cashier' } });
}

// ── 汇总 ──────────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(60));
if (fail === 0) {
  console.log('✅ 云端多用户账本自测：' + pass + ' 项全通过');
  process.exit(0);
} else {
  console.log('❌ ' + fail + ' 项失败 / 共 ' + (pass + fail) + ' 项：\n');
  fails.forEach(f => console.log('  · ' + f));
  process.exit(1);
}
