/**
 * 财务工作台 · B 档多用户账本 Worker（Cloudflare Worker + D1）
 *
 * 一个 Worker 同时提供两套东西：
 *   ① 老的单机云备份（端到端加密密文，/v1/backup、/v1/meta）—— 老客户端完全不受影响；
 *   ② 新的多用户账本（账号 / 角色 / 增量提交 / 审计 / 快照）—— 换台电脑还是同一本账。
 *
 * 设计原则（与 docs/方案_多用户生产部署.md 3.1–3.6 一致）：
 *   · 不做「整本 PUT」。客户端只提交变动的单据（add/update/delete + 单据 + version），
 *     服务端按 (book_id, mod, id) 落行，用 version 做乐观锁 —— 两个人改不同单据互不覆盖，
 *     改同一张单第二个人拿到 409 + 最新那条。
 *   · audit 只追加。本文件里没有任何 UPDATE audit / DELETE audit 的代码路径。
 *   · 权限在服务端判。前端隐藏按钮只是体验，绕不过这里。
 *
 * 本机测试：tools/cloud-selftest.mjs 用 node:sqlite 造一个 D1 形状的 shim 跑同一份逻辑。
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400'
};

const MAX_BODY = 1900000;            // D1 单行上限 2,000,000 B，留余量
const SESSION_DAYS = 7;              // v244：会话 30 天收短到 7 天（丢了重登不麻烦，泄露窗口小得多）
const PBKDF2_ITERS = 100000;
const PULL_LIMIT = 5000;             // 单次增量拉取上限；超过要靠 hasMore 续拉，不能一次跳过

/* v244 限速：登录 / 注册各按「邮箱 + IP」和「IP」两个维度计数。
   计数落在 D1 的 ratelimit 表里（见 schema.sql），窗口内超限直接 429。 */
const RL = {
  signupIp:  { limit: 10, win: 3600 },   // 同一 IP 每小时最多注册 10 个
  loginUser: { limit: 10, win: 900 },    // 同一邮箱 15 分钟内最多试 10 次
  loginIp:   { limit: 30, win: 900 }     // 同一 IP 15 分钟内最多试 30 次
};

// 角色 → 能力。mods 为 '*' 表示所有模块；cashier 只能动资金流水（读也只看资金）。
const ROLES = {
  owner:      { read: 1, write: 1, mods: '*',      audit: 1, admin: 1, readMods: '*' },
  accountant: { read: 1, write: 1, mods: '*',      audit: 1, admin: 0, readMods: '*' },
  cashier:    { read: 1, write: 1, mods: ['fund'], audit: 0, admin: 0, readMods: ['fund'] },
  viewer:     { read: 1, write: 0, mods: [],       audit: 0, admin: 0, readMods: '*' }
};

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS }
  });
}

function hex(buf) {
  const u8 = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < u8.length; i++) out += u8[i].toString(16).padStart(2, '0');
  return out;
}

async function sha256hex(s) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

async function pbkdf2(password, saltHex, iters) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array((saltHex.match(/../g) || []).map(h => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iters || PBKDF2_ITERS, hash: 'SHA-256' }, key, 256);
  return hex(bits);
}

function randHex(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return hex(b);
}

// ── 薄薄一层 DB 访问，D1 与 node:sqlite shim 都能用 ───────────────────────────
async function qAll(env, sql, ...p) {
  const r = await env.DB.prepare(sql).bind(...p).all();
  return (r && r.results) || [];
}
async function qFirst(env, sql, ...p) {
  return await env.DB.prepare(sql).bind(...p).first();
}
async function qRun(env, sql, ...p) {
  const r = await env.DB.prepare(sql).bind(...p).run();
  return (r && r.meta && typeof r.meta.changes === 'number') ? r.meta.changes
       : (r && typeof r.changes === 'number') ? r.changes : 0;
}

function can(role, action, mod) {
  const r = ROLES[role];
  if (!r) return false;
  if (action === 'read') return !!r.read;
  if (action === 'audit') return !!r.audit;
  if (action === 'admin') return !!r.admin;
  if (action === 'write') {
    if (!r.write) return false;
    return r.mods === '*' || (Array.isArray(r.mods) && r.mods.indexOf(mod) >= 0);
  }
  return false;
}

/* v244：读权限按模块收敛 —— 出纳只该看到资金流水，不该从 /records 把利润、工资全拉走。
   返回 null 表示「所有模块都能读」，否则返回允许的模块数组。 */
function readModsOf(role) {
  const r = ROLES[role];
  if (!r) return [];
  return r.readMods === '*' ? null : (r.readMods || []);
}

/* v244：滑动窗口限速。窗口过期自动清零；超限返回 false。 */
async function rateOk(env, key, limit, winSec) {
  const now = Math.floor(Date.now() / 1000);
  await qRun(env,
    'INSERT INTO ratelimit (k, n, reset_at) VALUES (?, 1, ?) ' +
    'ON CONFLICT(k) DO UPDATE SET n = CASE WHEN ratelimit.reset_at <= ? THEN 1 ELSE ratelimit.n + 1 END, ' +
    'reset_at = CASE WHEN ratelimit.reset_at <= ? THEN excluded.reset_at ELSE ratelimit.reset_at END',
    key, now + winSec, now, now);
  const row = await qFirst(env, 'SELECT n, reset_at FROM ratelimit WHERE k = ?', key);
  return !row || row.reset_at <= now || row.n <= limit;
}

function nowISO() { return new Date().toISOString(); }

// ── 会话 ──────────────────────────────────────────────────────────────────
async function makeSession(env, uid) {
  const token = randHex(32);
  const k = await sha256hex(token);
  const at = nowISO();
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  await qRun(env, 'INSERT INTO sessions (k, uid, created_at, exp) VALUES (?, ?, ?, ?)', k, uid, at, exp);
  return token;
}

async function authUser(req, env) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const k = await sha256hex(m[1]);
  const row = await qFirst(env, 'SELECT uid, exp FROM sessions WHERE k = ?', k);
  if (!row) return null;
  if (row.exp < Math.floor(Date.now() / 1000)) return null;
  const u = await qFirst(env, 'SELECT uid, email, name FROM users WHERE uid = ?', row.uid);
  return u || null;
}

async function roleOf(env, bookId, uid) {
  const row = await qFirst(env, 'SELECT role FROM members WHERE book_id = ? AND uid = ?', bookId, uid);
  return row ? row.role : null;
}

function clientMeta(req) {
  return {
    ip: req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '',
    ua: (req.headers.get('user-agent') || '').slice(0, 300)
  };
}

async function audit(env, bookId, uid, action, mod, recId, before, after, meta) {
  await qRun(env,
    'INSERT INTO audit (book_id, uid, action, mod, rec_id, before, after, ip, ua, at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    bookId, uid, action, mod || null, recId || null,
    before == null ? null : JSON.stringify(before),
    after == null ? null : JSON.stringify(after),
    (meta && meta.ip) || '', (meta && meta.ua) || '', nowISO());
}

// ── 主路由 ────────────────────────────────────────────────────────────────
export async function handle(req, env) {
  const url = new URL(req.url);
  const path = url.pathname;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (path === '/health') return json({ ok: true, mode: 'multiuser' });

  // ── 老接口：单机端到端加密备份 ──
  if (path === '/v1/backup' || path === '/v1/meta') return legacyBackup(req, env, url);

  // ── 注册 / 登录 ──
  if (path === '/v1/signup' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const email = String(b.v.email || '').trim().toLowerCase();
    const pwd = String(b.v.password || '');
    const name = String(b.v.name || '').trim();
    const ip = clientMeta(req).ip || 'no-ip';
    if (!(await rateOk(env, 'signup:ip:' + ip, RL.signupIp.limit, RL.signupIp.win)))
      return json({ error: '注册太频繁了，过一会儿再试' }, 429);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: '邮箱格式不对' }, 400);
    if (pwd.length < 8) return json({ error: '密码至少 8 位' }, 400);
    if (await qFirst(env, 'SELECT uid FROM users WHERE email = ?', email)) return json({ error: '这个邮箱已经注册过了' }, 409);
    const uid = 'u_' + randHex(8);
    const salt = randHex(16);
    const hash = await pbkdf2(pwd, salt);
    await qRun(env, 'INSERT INTO users (uid,email,name,pwd_hash,salt,created_at) VALUES (?,?,?,?,?,?)',
      uid, email, name, hash, salt, nowISO());
    const token = await makeSession(env, uid);
    return json({ token, user: { uid, email, name } });
  }

  if (path === '/v1/login' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const email = String(b.v.email || '').trim().toLowerCase();
    const pwd = String(b.v.password || '');
    const ip = clientMeta(req).ip || 'no-ip';
    if (!(await rateOk(env, 'login:ip:' + ip, RL.loginIp.limit, RL.loginIp.win)))
      return json({ error: '登录尝试太频繁了，过一会儿再试' }, 429);
    if (email && !(await rateOk(env, 'login:user:' + email, RL.loginUser.limit, RL.loginUser.win)))
      return json({ error: '这个账号登录尝试太频繁了，过一会儿再试' }, 429);
    const u = await qFirst(env, 'SELECT uid,email,name,pwd_hash,salt FROM users WHERE email = ?', email);
    // 统一错误文案，不泄露邮箱是否注册过
    if (!u) return json({ error: '邮箱或密码不对' }, 401);
    const hash = await pbkdf2(pwd, u.salt);
    if (hash !== u.pwd_hash) return json({ error: '邮箱或密码不对' }, 401);
    const token = await makeSession(env, u.uid);
    return json({ token, user: { uid: u.uid, email: u.email, name: u.name } });
  }

  // 以下全部要登录
  const me = await authUser(req, env);
  if (!me) return json({ error: '请先登录' }, 401);

  if (path === '/v1/logout' && req.method === 'POST') {
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
    if (m) await qRun(env, 'DELETE FROM sessions WHERE k = ?', await sha256hex(m[1]));
    return json({ ok: true });
  }

  // 改密码：要旧密码（已登录也要，防止别人拿你电脑改掉）
  if (path === '/v1/password' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const oldPwd = String(b.v.oldPassword || '');
    const newPwd = String(b.v.newPassword || '');
    if (newPwd.length < 8) return json({ error: '新密码至少 8 位' }, 400);
    const u = await qFirst(env, 'SELECT pwd_hash, salt FROM users WHERE uid = ?', me.uid);
    if (!u) return json({ error: '账号不存在' }, 404);
    if (await pbkdf2(oldPwd, u.salt) !== u.pwd_hash) return json({ error: '旧密码不对' }, 401);
    const salt = randHex(16);
    const hash = await pbkdf2(newPwd, salt);
    await qRun(env, 'UPDATE users SET pwd_hash = ?, salt = ? WHERE uid = ?', hash, salt, me.uid);
    // 改完把该账号其它设备的会话全部踢下线，只留当前这台
    const m2 = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
    const keep = m2 ? await sha256hex(m2[1]) : '';
    await qRun(env, 'DELETE FROM sessions WHERE uid = ? AND k != ?', me.uid, keep);
    return json({ ok: true });
  }

  if (path === '/v1/me' && req.method === 'GET') {
    const books = await qAll(env,
      'SELECT b.id, b.name, m.role, b.created_at FROM books b JOIN members m ON m.book_id = b.id WHERE m.uid = ? ORDER BY b.created_at',
      me.uid);
    return json({ user: me, books });
  }

  /* v244：登出所有设备（POST /v1/logout-all）—— 账号级别，在账本路由之前处理 */
  if (path === '/v1/logout-all' && req.method === 'POST') {
    await qRun(env, 'DELETE FROM sessions WHERE uid = ?', me.uid);
    return json({ ok: true });
  }

  // ── 账本集合 ──
  if (path === '/v1/books' && req.method === 'GET') {
    const books = await qAll(env,
      'SELECT b.id, b.name, m.role, b.created_at, b.seq_head FROM books b JOIN members m ON m.book_id = b.id WHERE m.uid = ? ORDER BY b.created_at',
      me.uid);
    return json({ books });
  }

  if (path === '/v1/books' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const name = String(b.v.name || '').trim() || '我的账本';
    const id = 'b_' + randHex(8);
    await qRun(env, 'INSERT INTO books (id,name,owner_uid,created_at,seq_head) VALUES (?,?,?,?,0)',
      id, name, me.uid, nowISO());
    await qRun(env, 'INSERT INTO members (book_id,uid,role,added_at) VALUES (?,?,?,?)', id, me.uid, 'owner', nowISO());
    await audit(env, id, me.uid, 'book.create', null, null, null, { name }, clientMeta(req));
    return json({ book: { id, name, role: 'owner' } });
  }

  // ── /v1/books/:id/... ──
  const mb = /^\/v1\/books\/([A-Za-z0-9_]+)(?:\/(.*))?$/.exec(path);
  if (!mb) return json({ error: 'not found' }, 404);
  const bookId = mb[1];
  const rest = mb[2] || '';
  const role = await roleOf(env, bookId, me.uid);
  if (!role) return json({ error: '这本账不在你名下' }, 403);
  const meta = clientMeta(req);

  // 拉增量
  if (rest === 'records' && req.method === 'GET') {
    if (!can(role, 'read')) return json({ error: '没有读权限' }, 403);
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    // v244：出纳只能读资金流水（以前 /records 会把利润/工资全拉走）
    const allow = readModsOf(role);
    const modFilter = allow ? ' AND mod IN (' + allow.map(() => '?').join(',') + ')' : '';
    const modParams = allow ? allow : [];
    const rows = await qAll(env,
      'SELECT mod, id, data, version, deleted, updated_seq FROM records WHERE book_id = ? AND updated_seq > ?' + modFilter +
      ' ORDER BY updated_seq LIMIT ' + (PULL_LIMIT + 1),
      bookId, since, ...modParams);
    /* v244 修游标：以前不管截没截断都返回 books.seq_head，客户端一置到底 →
       一旦某次结果被 LIMIT 截断，中间那批记录就永远跳过了。
       现在：还有更多就只回本批最大 seq，让客户端接着拉；拉完了才给真正的 head。 */
    const hasMore = rows.length > PULL_LIMIT;
    const page = hasMore ? rows.slice(0, PULL_LIMIT) : rows;
    let cursor;
    if (hasMore) {
      cursor = page.length ? page[page.length - 1].updated_seq : since;
    } else {
      const head = await qFirst(env, 'SELECT seq_head FROM books WHERE id = ?', bookId);
      cursor = head ? head.seq_head : since;
    }
    return json({
      seq: cursor,
      hasMore: hasMore,
      records: page.map(r => ({
        mod: r.mod, id: r.id, version: r.version, deleted: !!r.deleted,
        seq: r.updated_seq, data: r.deleted ? null : safeParse(r.data)
      }))
    });
  }

  // 提交增量
  if (rest === 'apply' && req.method === 'POST') {
    // 这里只拦「一点写权限都没有的人」；具体到某个模块能不能写，在下面逐条判
    if (!ROLES[role] || !ROLES[role].write) return json({ error: '没有写法权限' }, 403);
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const ops = Array.isArray(b.v.ops) ? b.v.ops : [];
    if (!ops.length) return json({ error: 'ops 为空' }, 400);
    if (ops.length > 500) return json({ error: '一次最多 500 条' }, 400);

    /* v244 修原子性：以前「先 SELECT seq_head 到本地变量、循环里 seq+=1、最后一次 UPDATE」，
       两个请求并发会拿到同一个起始号 → 写出重复 updated_seq，增量拉取（> since）必漏记录。
       现在改成「一次原子预占号段」：UPDATE ... seq_head = seq_head + 本次最多需要条数，
       RETURNING 拿到新头，反推本批起始号。即使有并发，每批拿到的是互不重叠的连续段。 */
    const wantOps = ops.length;
    const bump = await qFirst(env,
      'UPDATE books SET seq_head = seq_head + ? WHERE id = ? RETURNING seq_head', wantOps, bookId);
    const newHead = bump && bump.seq_head != null ? bump.seq_head : 0;
    let seq = newHead - wantOps;   // 本批从这里的下一个号开始用
    const applied = [], conflicts = [];

    for (const op of ops) {
      const mod = String(op.mod || '');
      const id = String(op.id || '');
      const action = String(op.action || 'update');
      if (!mod || !id) { conflicts.push({ mod, id, reason: 'bad op' }); continue; }
      if (!can(role, 'write', mod)) { conflicts.push({ mod, id, reason: 'no-permission', role }); continue; }

      const cur = await qFirst(env,
        'SELECT data, version, deleted, updated_seq, updated_by FROM records WHERE book_id=? AND mod=? AND id=?',
        bookId, mod, id);

      if (action === 'create') {
        if (cur && !cur.deleted) { conflicts.push({ mod, id, reason: 'exists', version: cur.version }); continue; }
        seq += 1;
        const payload = JSON.stringify(op.data == null ? {} : op.data);
        if (payload.length > MAX_BODY) { seq -= 1; conflicts.push({ mod, id, reason: 'too-large' }); continue; }
        if (cur) {
          await qRun(env,
            'UPDATE records SET data=?, version=version+1, deleted=0, updated_seq=?, updated_at=?, updated_by=? WHERE book_id=? AND mod=? AND id=?',
            payload, seq, nowISO(), me.uid, bookId, mod, id);
          await audit(env, bookId, me.uid, 'restore', mod, id, safeParse(cur.data), safeParse(payload), meta);
        } else {
          await qRun(env,
            'INSERT INTO records (book_id,mod,id,data,version,deleted,updated_seq,updated_at,updated_by) VALUES (?,?,?,?,1,0,?,?,?)',
            bookId, mod, id, payload, seq, nowISO(), me.uid);
          await audit(env, bookId, me.uid, 'create', mod, id, null, safeParse(payload), meta);
        }
        applied.push({ mod, id, version: (cur ? cur.version + 1 : 1), seq });
        continue;
      }

      const expect = parseInt(op.version, 10);
      if (!cur || cur.deleted) { conflicts.push({ mod, id, reason: 'missing' }); continue; }
      if (!Number.isFinite(expect) || expect !== cur.version) {
        conflicts.push({ mod, id, reason: 'stale', version: cur.version, data: safeParse(cur.data) });
        continue;
      }

      if (action === 'update') {
        const payload = JSON.stringify(op.data == null ? {} : op.data);
        if (payload.length > MAX_BODY) { conflicts.push({ mod, id, reason: 'too-large' }); continue; }
        seq += 1;
        const n = await qRun(env,
          'UPDATE records SET data=?, version=version+1, deleted=0, updated_seq=?, updated_at=?, updated_by=? ' +
          'WHERE book_id=? AND mod=? AND id=? AND version=? AND deleted=0',
          payload, seq, nowISO(), me.uid, bookId, mod, id, expect);
        if (!n) { seq -= 1; conflicts.push({ mod, id, reason: 'race' }); continue; }
        await audit(env, bookId, me.uid, 'update', mod, id, safeParse(cur.data), safeParse(payload), meta);
        applied.push({ mod, id, version: expect + 1, seq });
        continue;
      }

      if (action === 'delete') {
        seq += 1;
        const n = await qRun(env,
          'UPDATE records SET deleted=1, version=version+1, updated_seq=?, updated_at=?, updated_by=? ' +
          'WHERE book_id=? AND mod=? AND id=? AND version=? AND deleted=0',
          seq, nowISO(), me.uid, bookId, mod, id, expect);
        if (!n) { seq -= 1; conflicts.push({ mod, id, reason: 'race' }); continue; }
        await audit(env, bookId, me.uid, 'delete', mod, id, safeParse(cur.data), null, meta);
        applied.push({ mod, id, version: expect + 1, seq });
        continue;
      }

      conflicts.push({ mod, id, reason: 'unknown-action' });
    }

    /* 预占时按 ops.length 多占了几格，实际只用了 (seq - startSeq) 格，把没用到的退回去。
       用 MAX(seq_head - 剩余, 已用到的最高号) 保证不会把并发请求的号盖回去。 */
    const used = seq - (newHead - wantOps);
    const idle = wantOps - used;
    if (idle > 0) {
      await qRun(env,
        'UPDATE books SET seq_head = seq_head - ? WHERE id = ? AND seq_head = ?', idle, bookId, newHead);
      seq = newHead - wantOps + used;
    }
    return json({ seq, applied, conflicts });
  }

  // 审计
  if (rest === 'audit' && req.method === 'GET') {
    if (!can(role, 'audit')) return json({ error: '没有看审计的权限' }, 403);
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const uid = url.searchParams.get('uid') || '';
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '200', 10) || 200, 1000);
    let sql = 'SELECT seq,uid,action,mod,rec_id,before,after,ip,ua,at FROM audit WHERE book_id = ?';
    const p = [bookId];
    if (from) { sql += ' AND at >= ?'; p.push(from); }
    if (to) { sql += ' AND at <= ?'; p.push(to); }
    if (uid) { sql += ' AND uid = ?'; p.push(uid); }
    sql += ' ORDER BY seq DESC LIMIT ?'; p.push(limit);
    const rows = await qAll(env, sql, ...p);
    return json({
      audit: rows.map(r => ({
        seq: r.seq, uid: r.uid, action: r.action, mod: r.mod, id: r.rec_id,
        before: safeParse(r.before), after: safeParse(r.after), ip: r.ip, ua: r.ua, at: r.at
      }))
    });
  }

  // 快照
  if (rest === 'snapshot' && req.method === 'POST') {
    // 快照是「给整本账留个底」，只要有一点写权限就行，不按模块卡
    if (!ROLES[role] || !ROLES[role].write) return json({ error: '没有权限' }, 403);
    const rows = await qAll(env,
      'SELECT mod,id,data,version,deleted FROM records WHERE book_id = ? AND deleted = 0', bookId);
    const payload = JSON.stringify({ book: bookId, at: nowISO(), count: rows.length, records: rows });
    if (payload.length > MAX_BODY) return json({ error: '这本账太大，单条快照存不下，请用「导出」备份', bytes: payload.length }, 413);
    const at = nowISO();
    await qRun(env, 'INSERT INTO snapshots (book_id,at,bytes,data) VALUES (?,?,?,?)', bookId, at, payload.length, payload);
    await audit(env, bookId, me.uid, 'snapshot', null, null, null, { bytes: payload.length, count: rows.length }, meta);
    return json({ ok: true, at, bytes: payload.length, count: rows.length });
  }

  if (rest === 'snapshots' && req.method === 'GET') {
    if (!can(role, 'read')) return json({ error: '没有权限' }, 403);
    const rows = await qAll(env, 'SELECT id,at,bytes FROM snapshots WHERE book_id = ? ORDER BY id DESC', bookId);
    return json({ snapshots: rows });
  }

  const ms = /^snapshots\/(\d+)$/.exec(rest);
  if (ms && req.method === 'GET') {
    if (!can(role, 'read')) return json({ error: '没有权限' }, 403);
    const row = await qFirst(env, 'SELECT at,bytes,data FROM snapshots WHERE book_id = ? AND id = ?', bookId, parseInt(ms[1], 10));
    if (!row) return json({ error: '没有这份快照' }, 404);
    return json({ at: row.at, bytes: row.bytes, data: safeParse(row.data) });
  }

  // 成员
  if (rest === 'members') {
    if (req.method === 'GET') {
      if (!can(role, 'read')) return json({ error: '没有权限' }, 403);
      const rows = await qAll(env,
        'SELECT m.uid, m.role, m.added_at, u.email, u.name FROM members m JOIN users u ON u.uid = m.uid WHERE m.book_id = ? ORDER BY m.added_at',
        bookId);
      return json({ members: rows });
    }
    if (req.method === 'POST') {
      if (!can(role, 'admin')) return json({ error: '只有账本所有者能加人' }, 403);
      const b = await readJson(req);
      if (b.err) return json({ error: b.err }, 400);
      const email = String(b.v.email || '').trim().toLowerCase();
      const want = String(b.v.role || 'viewer');
      if (!ROLES[want]) return json({ error: '角色不存在' }, 400);
      if (want === 'owner') return json({ error: '所有者不能直接加，请转让' }, 400);
      const u = await qFirst(env, 'SELECT uid,email,name FROM users WHERE email = ?', email);
      if (!u) return json({ error: '这个邮箱还没注册，让对方先注册一个账号' }, 404);
      const ex = await qFirst(env, 'SELECT role FROM members WHERE book_id=? AND uid=?', bookId, u.uid);
      if (ex) return json({ error: '已经是成员了', role: ex.role }, 409);
      await qRun(env, 'INSERT INTO members (book_id,uid,role,added_at) VALUES (?,?,?,?)', bookId, u.uid, want, nowISO());
      await audit(env, bookId, me.uid, 'member.add', null, u.uid, null, { role: want, email }, meta);
      return json({ ok: true, member: { uid: u.uid, email: u.email, name: u.name, role: want } });
    }
  }

  const md = /^members\/([A-Za-z0-9_]+)$/.exec(rest);
  if (md && req.method === 'DELETE') {
    if (!can(role, 'admin')) return json({ error: '只有账本所有者能移除成员' }, 403);
    const target = md[1];
    if (target === me.uid) return json({ error: '不能移除自己（所有者）' }, 400);
    const before = await qFirst(env, 'SELECT role FROM members WHERE book_id=? AND uid=?', bookId, target);
    if (!before) return json({ error: '不是成员' }, 404);
    await qRun(env, 'DELETE FROM members WHERE book_id=? AND uid=?', bookId, target);
    await audit(env, bookId, me.uid, 'member.remove', null, target, { role: before.role }, null, meta);
    return json({ ok: true });
  }

  /* v244：改角色（PATCH members/:uid { role }） */
  if (md && req.method === 'PATCH') {
    if (!can(role, 'admin')) return json({ error: '只有账本所有者能改角色' }, 403);
    const target = md[1];
    if (target === me.uid) return json({ error: '不能改自己的角色' }, 400);
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const want = String(b.v.role || '');
    if (!ROLES[want]) return json({ error: '角色不存在' }, 400);
    if (want === 'owner') return json({ error: '所有者请用「转让」，不要在这里改' }, 400);
    const before = await qFirst(env, 'SELECT role FROM members WHERE book_id=? AND uid=?', bookId, target);
    if (!before) return json({ error: '不是成员' }, 404);
    if (before.role === want) return json({ ok: true, role: want });
    await qRun(env, 'UPDATE members SET role=? WHERE book_id=? AND uid=?', want, bookId, target);
    await audit(env, bookId, me.uid, 'member.role', null, target, { role: before.role }, { role: want }, meta);
    return json({ ok: true, role: want });
  }

  /* v244：转让所有者（POST members/:uid/transfer）—— 原所有者降为会计，目标升为 owner。 */
  const mt = /^members\/([A-Za-z0-9_]+)\/transfer$/.exec(rest);
  if (mt && req.method === 'POST') {
    if (!can(role, 'admin')) return json({ error: '只有账本所有者能转让' }, 403);
    const target = mt[1];
    if (target === me.uid) return json({ error: '这本账已经是你的了' }, 400);
    const before = await qFirst(env, 'SELECT role FROM members WHERE book_id=? AND uid=?', bookId, target);
    if (!before) return json({ error: '对方不是成员，先加进来再转让' }, 404);
    await qRun(env, 'UPDATE members SET role=? WHERE book_id=? AND uid=?', 'owner', bookId, target);
    await qRun(env, 'UPDATE members SET role=? WHERE book_id=? AND uid=?', 'accountant', bookId, me.uid);
    await qRun(env, 'UPDATE books SET owner_uid=? WHERE id=?', target, bookId);
    await audit(env, bookId, me.uid, 'book.transfer', null, target, { owner: me.uid }, { owner: target }, meta);
    return json({ ok: true, owner: target });
  }

  return json({ error: 'not found' }, 404);
}

// ── 老接口 ────────────────────────────────────────────────────────────────
async function legacyBackup(req, env, url) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
  const token = m ? m[1] : '';
  if (token.length < 16 || token.length > 200) return json({ error: 'missing or bad token' }, 401);
  const k = await sha256hex(token);

  if (url.pathname === '/v1/meta' && req.method === 'GET') {
    const row = await qFirst(env, 'SELECT size, updated_at FROM backups WHERE k = ?', k);
    if (!row) return json({ error: 'no backup' }, 404);
    return json({ size: row.size, updatedAt: row.updated_at });
  }
  if (url.pathname === '/v1/backup' && req.method === 'PUT') {
    const body = (await req.text()).trim();
    if (!body) return json({ error: 'empty body' }, 400);
    if (body.length > MAX_BODY) return json({ error: 'too large', max: MAX_BODY }, 413);
    const at = nowISO();
    await qRun(env,
      'INSERT INTO backups (k, blob, size, updated_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT(k) DO UPDATE SET blob = excluded.blob, size = excluded.size, updated_at = excluded.updated_at',
      k, body, body.length, at);
    return json({ ok: true, size: body.length, updatedAt: at });
  }
  if (url.pathname === '/v1/backup' && req.method === 'GET') {
    const row = await qFirst(env, 'SELECT blob, size, updated_at FROM backups WHERE k = ?', k);
    if (!row) return json({ error: 'no backup' }, 404);
    return json({ cipher: row.blob, size: row.size, updatedAt: row.updated_at });
  }
  return json({ error: 'method not allowed' }, 405);
}

async function readJson(req) {
  let raw;
  try { raw = await req.text(); } catch (e) { return { err: '读不到请求体' }; }
  if (!raw) return { v: {} };
  if (raw.length > 4 * MAX_BODY) return { err: '请求体太大' };
  try { return { v: JSON.parse(raw) || {} }; } catch (e) { return { err: 'JSON 格式不对' }; }
}

function safeParse(s) {
  if (s == null) return null;
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch (e) { return null; }
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      /* v244：不再把内部错误原文回显给客户端（可能泄露表名 / SQL / 路径）。
         细节只写进 Worker 日志，客户端拿到一个可查的短 id。 */
      const rid = randHex(6);
      try { console.error('[worker] ' + rid + ' ' + (e && e.stack ? e.stack : String(e))); } catch (x) { }
      return json({ error: '服务器内部错误，请稍后再试（错误码 ' + rid + '）', rid }, 500);
    }
  }
};
