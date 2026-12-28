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

/* v245：CORS 从 `*` 收紧成白名单。
   · 浏览器带来的 Origin 在白名单里才回显它；不在白名单就**不发** Access-Control-Allow-Origin，
     浏览器自己会拦下来（curl / 服务端调用没有 Origin，不受影响）。
   · 白名单 = 三个正式域名 + env.ALLOW_ORIGINS 追加（逗号分隔）+ 本机调试的 localhost / 127.0.0.1 任意端口。
   · 不用 `*` 的原因：登录 token 存在 localStorage，`*` 等于任何站点都能替用户发请求。
   · 顺手修一个 v242 就埋着的坑：Allow-Methods 里漏了 PATCH，而「改成员角色」正是 PATCH —— 
     浏览器预检过不去，真机上那一步根本点不动（本机 selftest 不经过浏览器所以一直没暴露）。 */
const DEFAULT_ORIGINS = [
  'https://cw.1211.cc.cd',
  'https://fin-workbench.pages.dev',
  'https://fin-workbench-cloud.tel9980.workers.dev'
];
const LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function originAllowed(origin, env) {
  if (!origin) return false;
  if (LOCAL_ORIGIN_RE.test(origin)) return true;
  const list = DEFAULT_ORIGINS.slice();
  String((env && env.ALLOW_ORIGINS) || '').split(',').forEach((s) => {
    s = s.trim();
    if (s) list.push(s);
  });
  return list.indexOf(origin) >= 0;
}

function corsHeaders(origin, env) {
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400'
  };
  if (!origin) return h;                        // 非浏览器请求：不需要 CORS 头
  if (originAllowed(origin, env)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Vary'] = 'Origin';
  }
  return h;                                     // 不在白名单：不带 ACAO，浏览器会拦
}

const MAX_BODY = 1900000;            // D1 单行上限 2,000,000 B，留余量
/* v249：按 UTF-8 字节算，不是字符串长度 —— 中文一个字 3 字节，payload.length 1.9M 的中文
   实际 5.7MB，写进去 D1 直接报错（而且报在事务中间）。 */
const byteLen = function (s) { return new TextEncoder().encode(s).length; };
const SESSION_DAYS = 7;              // v244：会话 30 天收短到 7 天（丢了重登不麻烦，泄露窗口小得多）
const PBKDF2_ITERS = 100000;
const PULL_LIMIT = 5000;             // 单次增量拉取上限；超过要靠 hasMore 续拉，不能一次跳过

/* v244 限速：登录 / 注册各按「邮箱 + IP」和「IP」两个维度计数。
   计数落在 D1 的 ratelimit 表里（见 schema.sql），窗口内超限直接 429。 */
const RL = {
  signupIp:  { limit: 10, win: 3600 },   // 同一 IP 每小时最多注册 10 个
  loginUser: { limit: 10, win: 900 },    // 同一邮箱 15 分钟内最多试 10 次
  loginIp:   { limit: 30, win: 900 },    // 同一 IP 15 分钟内最多试 30 次
  /* v245：验证码相关的限速 —— 发信是有成本的（也可能被拿去刷别人邮箱），必须分开计数 */
  codeIp:    { limit: 20, win: 3600 },   // 同一 IP 每小时最多要 20 次验证码
  codeEmail: { limit: 5,  win: 3600 },   // 同一邮箱每小时最多 5 封
  resetIp:   { limit: 20, win: 3600 }    // 同一 IP 每小时最多试 20 次重置
};

// 角色 → 能力。mods 为 '*' 表示所有模块；cashier 只能动资金流水（读也只看资金）。
// v250 新增 admin（超级管理员）：除了所有权操作（转让 / 删账本），跟 owner 一样。
// v250 新增 owner 能力位：把「管成员」和「所有权」拆开 —— admin 能加人 / 改角色 / 移人，
//   但不能转让所有者、不能删账本（那两条只有 owner 能做）。
//   以前 admin 只是一个「能力位」，owner 独占；现在它是一等角色，且每本账可自定义（见 book_roles）。
const ROLES = {
  owner:      { read: 1, write: 1, mods: '*',      audit: 1, admin: 1, owner: 1, readMods: '*' },
  admin:      { read: 1, write: 1, mods: '*',      audit: 1, admin: 1, owner: 0, readMods: '*' },
  accountant: { read: 1, write: 1, mods: '*',      audit: 1, admin: 0, owner: 0, readMods: '*' },
  cashier:    { read: 1, write: 1, mods: ['fund'], audit: 0, admin: 0, owner: 0, readMods: ['fund'] },
  viewer:     { read: 1, write: 0, mods: [],       audit: 0, admin: 0, owner: 0, readMods: '*' }
};

// v250：把常量里的数组字段规范化成同一形状（'*' 或数组），自定义覆盖时好合并。
function normMods(v, def) {
  if (v === '*' || v === null || v === undefined) return def === '*' ? '*' : (def || []);
  if (Array.isArray(v)) return v;
  try { var a = JSON.parse(v); return Array.isArray(a) ? a : (def === '*' ? '*' : (def || [])); } catch (e) { return def === '*' ? '*' : (def || []); }
}

// v250：这本账这个角色的「实际能力」= 默认 ∪ 本账自定义覆盖（book_roles.customized=1 才生效）。
//   返回 null 表示角色不存在。这样甲账的出纳只能动资金、乙账的出纳可以看预算，不用共用一份常量。
async function roleCaps(env, bookId, role) {
  const def = ROLES[role];
  if (!def) return null;
  const row = await qFirst(env, 'SELECT * FROM book_roles WHERE book_id = ? AND role = ?', bookId, role);
  if (!row || !row.customized) return Object.assign({}, def);
  return {
    read: row.read ? 1 : 0,
    write: row.write ? 1 : 0,
    mods: normMods(row.mods, def.mods),
    audit: row.audit ? 1 : 0,
    admin: row.admin ? 1 : 0,
    owner: 0,                       // 所有权只有「转让」一条路，这里永远不给
    readMods: normMods(row.readMods, def.readMods)
  };
}

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(extra || {}) }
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

// v250：能力判断改成吃「这本账这个角色的实际能力」caps，而不是全局常量 ——
// 自定义角色（book_roles）才跟常量对得上号。
function can(caps, action, mod) {
  if (!caps) return false;
  if (action === 'read') return !!caps.read;
  if (action === 'audit') return !!caps.audit;
  if (action === 'admin') return !!caps.admin;
  if (action === 'owner') return !!caps.owner;   // v250：所有权操作（转让 / 删账本）单独一位
  if (action === 'write') {
    if (!caps.write) return false;
    return caps.mods === '*' || (Array.isArray(caps.mods) && caps.mods.indexOf(mod) >= 0);
  }
  return false;
}

/* v244：读权限按模块收敛 —— 出纳只该看到资金流水，不该从 /records 把利润、工资全拉走。
   返回 null 表示「所有模块都能读」，否则返回允许的模块数组。 */
function readModsOf(caps) {
  if (!caps) return [];
  return caps.readMods === '*' ? null : (caps.readMods || []);
}

/* v247：账套级配置（期初 / 税率 / 预算 / 关账 / 字段维度 / 年结…）也走 records 同步 ——
   放在 mod='__book' 下，一段配置一条记录（id=段名），跟单据一样有 version 和审计。
   这样同一本账在不同设备上看到的期初、税率、关账状态不再各算各的。 */
const BOOK_CFG_MOD = '__book';
const BOOK_CFG_IDS = ['opening', 'reports', 'budgets', 'targets', 'closings', 'yearClose', 'fields', 'dims',
  'dimOptions', 'templates', 'materials', 'partyTags', 'ownerSnaps', 'ownerHeads', 'adjust', 'voucherAck',
  'nettings', 'aliases', 'meta', 'settings'];

/* 单据落在哪个月：按业务日期（date 前 7 位 YYYY-MM）；没有日期就不算落在任何月 */
function cfgMonthOf(data) {
  if (!data || typeof data !== 'object') return '';
  // v249：除了 date，还认 month / period / ym —— 有些模块的单据只存月份不存日期，
  //       以前取不到月份就当「不在关账月」，换台设备就能改掉已关账月份的单。
  const d = String(data.date || data.month || data.period || data.ym || '');
  return /^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : '';
}
/* 已关账月份表；账套设置里显式勾了「允许修改已关账月份」就返回 null（不拦） */
function closedMonthsOf(cfg) {
  const st = cfg && cfg.settings && typeof cfg.settings === 'object' ? cfg.settings : {};
  if (st.allowClosedEdit) return null;
  return (cfg && cfg.closings && typeof cfg.closings === 'object') ? cfg.closings : {};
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

// ── v245：邮箱验证码（注册 / 找回密码） ──────────────────────────────────────
/* 为什么要有：v244 之前注册只要邮箱+密码，填一个别人的邮箱也能注册 —— 邮箱是账号标识，
   不验证等于谁都能占别人的地址；找回密码更是必须能收到信才能做。
   这里不引第三方 SDK，直接打 Resend 的 HTTP 接口（env.RESEND_API_KEY / env.MAIL_FROM）。
   没配邮件服务时：生产环境明确报「邮箱服务未配置」，绝不悄悄放行。 */

const CODE_TTL = 600;          // 验证码 10 分钟有效
const CODE_TRIES = 5;          // 同一验证码最多试 5 次，超过作废

function sixDigit() {
  const n = new DataView(crypto.getRandomValues(new Uint8Array(4)).buffer).getUint32(0);
  return String(n % 1000000).padStart(6, '0');
}

async function codeHash(email, code) {
  return sha256hex('v245|' + email + '|' + code);
}

async function sendMail(env, to, subject, text) {
  const key = env && env.RESEND_API_KEY;
  const from = (env && env.MAIL_FROM) || '财务工作台 <no-reply@1211.cc.cd>';
  if (!key) return { ok: false, reason: 'no-provider' };
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ from: from, to: [to], subject: subject, text: text })
    });
    if (!r.ok) {
      let d = '';
      try { d = await r.text(); } catch (e) { }
      return { ok: false, reason: 'provider-error', status: r.status, detail: d.slice(0, 300) };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'network', detail: String(e && e.message || e).slice(0, 200) };
  }
}

/* 发一个验证码：先清掉旧的同类未用码（同一邮箱同时只有一个有效），再落新码。 */
async function issueCode(env, purpose, email) {
  const code = sixDigit();
  const exp = Math.floor(Date.now() / 1000) + CODE_TTL;
  await qRun(env, 'DELETE FROM email_codes WHERE purpose = ? AND email = ? AND used = 0', purpose, email);
  await qRun(env,
    'INSERT INTO email_codes (purpose, email, code_hash, exp, used, tries, created_at) VALUES (?,?,?,?,0,0,?)',
    purpose, email, await codeHash(email, code), exp, nowISO());
  return code;
}

/* 校验验证码：对了返回 { ok:true } 并把该码标记已用；错了返回 { ok:false, reason }。
   「错」也计数 —— 6 位数只有一百万种，不计数就能被穷举。 */
async function checkCode(env, purpose, email, code) {
  code = String(code || '').trim();
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: 'format' };
  const row = await qFirst(env,
    'SELECT id, code_hash, exp, used, tries FROM email_codes WHERE purpose = ? AND email = ? AND used = 0 ORDER BY id DESC LIMIT 1',
    purpose, email);
  if (!row) return { ok: false, reason: 'none' };
  if (row.exp < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'expired' };
  if (row.tries >= CODE_TRIES) return { ok: false, reason: 'too-many' };
  const good = (await codeHash(email, code)) === row.code_hash;
  if (!good) {
    await qRun(env, 'UPDATE email_codes SET tries = tries + 1 WHERE id = ?', row.id);
    return { ok: false, reason: 'wrong' };
  }
  await qRun(env, 'UPDATE email_codes SET used = 1 WHERE id = ?', row.id);
  return { ok: true };
}

function codeErrText(reason) {
  if (reason === 'expired') return '验证码过期了，请重新获取';
  if (reason === 'too-many') return '试错次数太多，请重新获取验证码';
  if (reason === 'none') return '没有可用的验证码，请先点「获取验证码」';
  if (reason === 'format') return '验证码是 6 位数字';
  return '验证码不对';
}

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

/* v245：CORS 只在这一处落地 —— 路由内部一律不管跨域头，出口统一补。
   好处是以后新增任何一个接口都不会漏掉 CORS（v234 那次 PATCH 漏了就是这么漏的）。 */
export async function handle(req, env) {
  const cors = corsHeaders(req.headers.get('origin'), env);
  let res;
  try {
    res = await route(req, env);
  } catch (e) {
    throw e;
  }
  const h = new Headers(res.headers);
  Object.keys(cors).forEach(function (k) { h.set(k, cors[k]); });
  if (!h.has('Vary')) h.set('Vary', 'Origin');
  return new Response(res.body, { status: res.status, headers: h });
}

// ── 主路由 ────────────────────────────────────────────────────────────────
async function route(req, env) {
  const url = new URL(req.url);
  const path = url.pathname;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (path === '/health') return json({ ok: true, mode: 'multiuser' });

  // ── 老接口：单机端到端加密备份 ──
  if (path === '/v1/backup' || path === '/v1/meta') return legacyBackup(req, env, url);

  // ── 注册 / 登录 ──
  /* v245：邮箱验证开关。显式 REQUIRE_EMAIL_VERIFY=1 或配了 RESEND_API_KEY 即强制先收验证码；
     显式 0 可强制关掉。都没给时按「没配邮件服务」处理，不拦注册。 */
  function verifyRequired(env) {
    const v = String((env && (env.REQUIRE_EMAIL_VERIFY || env.ENVIRONMENT)) || '').toLowerCase();
    if (v === '1' || v === 'true' || v === 'production' || v === 'prod') return true;
    if (v === '0' || v === 'false' || v === 'off') return false;
    /* 没显式开关时：配了邮件服务就默认要求验证（能收信就能用），没配就不拦 —— 
       这样 prod 一加 RESEND_API_KEY 就自动生效，不会出现「填了 key 却还在裸奔」 */
    return !!(env && env.RESEND_API_KEY);
  }

  /* GET /v1/config —— 前端据此决定注册表单要不要显示「验证码」一栏，不用耍小聪明去猜。 */
  if (path === '/v1/config' && req.method === 'GET') {
    return json({ verifyEmail: verifyRequired(env), mailConfigured: !!(env && env.RESEND_API_KEY) });
  }

  /* POST /v1/signup/code {email} —— 发注册验证码（不需要登录） */
  if (path === '/v1/signup/code' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const email = String(b.v.email || '').trim().toLowerCase();
    const ip = clientMeta(req).ip || 'no-ip';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: '邮箱格式不对' }, 400);
    if (!(await rateOk(env, 'code:ip:' + ip, RL.codeIp.limit, RL.codeIp.win)))
      return json({ error: '要验证码太频繁了，过一会儿再试' }, 429);
    if (!(await rateOk(env, 'code:mail:' + email, RL.codeEmail.limit, RL.codeEmail.win)))
      return json({ error: '这个邮箱要验证码太频繁了，一小时后再试' }, 429);
    if (await qFirst(env, 'SELECT uid FROM users WHERE email = ?', email)) return json({ error: '这个邮箱已经注册过了，直接登录就行' }, 409);
    if (!verifyRequired(env)) return json({ ok: true, skipped: true });
    const code = await issueCode(env, 'signup', email);
    const m = await sendMail(env, email, '财务工作台 · 注册验证码', '你的注册验证码是 ' + code + '，10 分钟内有效。不是本人操作请忽略这封邮件。');
    if (!m.ok) {
      if (m.reason === 'no-provider') return json({ error: '服务器还没配邮件服务（RESEND_API_KEY），暂时发不了验证码，请联系管理员' }, 503);
      return json({ error: '验证码邮件发送失败，请稍后再试' }, 502);
    }
    return json({ ok: true, expiresIn: CODE_TTL });
  }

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
    /* v245：强制验证时，必须先拿到验证码；没配邮件服务就直说，不放行。 */
    if (verifyRequired(env)) {
      if (!(env && env.RESEND_API_KEY)) return json({ error: '服务器还没配邮件服务，暂时不能注册，请联系管理员' }, 503);
      const ck = await checkCode(env, 'signup', email, b.v.code);
      if (!ck.ok) return json({ error: codeErrText(ck.reason) }, 400);
    }
    const uid = 'u_' + randHex(8);
    const salt = randHex(16);
    const hash = await pbkdf2(pwd, salt);
    await qRun(env, 'INSERT INTO users (uid,email,name,pwd_hash,salt,created_at) VALUES (?,?,?,?,?,?)',
      uid, email, name, hash, salt, nowISO());
    const token = await makeSession(env, uid);
    return json({ token, user: { uid, email, name } });
  }

  /* ── v245：找回密码（不需要登录）────────────────────────────────────────
     POST /v1/password/forgot {email}  → 发验证码；无论邮箱是否存在都回 {ok:true}（不泄露注册情况）
     POST /v1/password/reset  {email, code, password} → 校验码 + 改密 + 踢掉所有会话 */
  if (path === '/v1/password/forgot' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const email = String(b.v.email || '').trim().toLowerCase();
    const ip = clientMeta(req).ip || 'no-ip';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: '邮箱格式不对' }, 400);
    if (!(await rateOk(env, 'reset:ip:' + ip, RL.resetIp.limit, RL.resetIp.win)))
      return json({ error: '操作太频繁了，过一会儿再试' }, 429);
    if (!(await rateOk(env, 'code:mail:' + email, RL.codeEmail.limit, RL.codeEmail.win)))
      return json({ error: '这个邮箱要验证码太频繁了，一小时后再试' }, 429);
    const u = await qFirst(env, 'SELECT uid FROM users WHERE email = ?', email);
    // 只有确实存在的账号才真发信；但对外一律同一句话
    if (u && env && env.RESEND_API_KEY) {
      const code = await issueCode(env, 'reset', email);
      await sendMail(env, email, '财务工作台 · 重置密码验证码', '你的重置密码验证码是 ' + code + '，10 分钟内有效。不是本人操作请立刻改密码。');
    }
    return json({ ok: true });
  }

  if (path === '/v1/password/reset' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.err) return json({ error: b.err }, 400);
    const email = String(b.v.email || '').trim().toLowerCase();
    const pwd = String(b.v.password || '');
    const ip = clientMeta(req).ip || 'no-ip';
    if (!(await rateOk(env, 'reset:ip:' + ip, RL.resetIp.limit, RL.resetIp.win)))
      return json({ error: '操作太频繁了，过一会儿再试' }, 429);
    if (pwd.length < 8) return json({ error: '新密码至少 8 位' }, 400);
    const u = await qFirst(env, 'SELECT uid FROM users WHERE email = ?', email);
    if (!u) return json({ error: '验证码不对' }, 400);   // 不暴露账号是否存在
    const ck = await checkCode(env, 'reset', email, b.v.code);
    if (!ck.ok) return json({ error: codeErrText(ck.reason) }, 400);
    const salt = randHex(16);
    const hash = await pbkdf2(pwd, salt);
    await qRun(env, 'UPDATE users SET pwd_hash = ?, salt = ? WHERE uid = ?', hash, salt, u.uid);
    await qRun(env, 'DELETE FROM sessions WHERE uid = ?', u.uid);   // 改完所有设备下线
    return json({ ok: true });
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
    for (const b of books) b.caps = (await roleCaps(env, b.id, b.role)) || { read: 0, write: 0, mods: [], audit: 0, admin: 0, owner: 0, readMods: [] };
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
    for (const b of books) b.caps = (await roleCaps(env, b.id, b.role)) || { read: 0, write: 0, mods: [], audit: 0, admin: 0, owner: 0, readMods: [] };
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
  // v250：这个人在本账里的能力位（读/写/模块/审计/管成员/所有权）。角色模板可被所有者改，
  // 所以每次请求都现算一次 —— 改完立刻生效，不用重启。
  const caps = await roleCaps(env, bookId, role);
  if (!caps) return json({ error: '角色不存在' }, 500);
  const meta = clientMeta(req);

  // 拉增量
  if (rest === 'records' && req.method === 'GET') {
    if (!can(caps, 'read')) return json({ error: '没有读权限' }, 403);
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    // v244：出纳只能读资金流水（以前 /records 会把利润/工资全拉走）
    const allow = readModsOf(caps);
    var modFilter = '', modParams = [];
    if (allow) {
      var mods = allow.filter(function (m) { return m !== BOOK_CFG_MOD; });
      if (mods.length) {
        // v251：v250 这里拼成了 `mod = ??`（缺逗号/IN），出纳一拉就 SQL 语法错；补成 IN 列表
        modFilter = ' AND (mod = ? OR mod IN (' + mods.map(() => '?').join(',') + '))';
        modParams = [BOOK_CFG_MOD].concat(mods);
      }
    }
    const rows = await qAll(env,
      'SELECT mod, id, data, version, deleted, updated_seq FROM records WHERE book_id = ? AND updated_seq > ?' + modFilter +
      ' ORDER BY updated_seq LIMIT ' + (PULL_LIMIT + 1),
      bookId, since, ...modParams);
    /* v249 修游标（第二次）：游标只能是「这一页里真正读到的最大的 updated_seq」。
       v244 只修了「被 LIMIT 截断」那一种跳号；没截断时仍给 books.seq_head，
       可 apply 是「先原子预占号段、再逐条写 records」—— 预占之后、写库之前来读的人，
       游标会被推到还没落库的号上，下次 since 就再也拉不到那些行（并发下必漏账）。
       现在：有行就前进到本页最后一条的号，没行就原地不动（下次还能再拉到）。
       出纳/只读角色读的是过滤后的子集，游标只代表「这个角色看到哪了」，
       所以响应里带上 role，客户端角色变了就把游标清零重拉（见 16e muPull）。 */
    const hasMore = rows.length > PULL_LIMIT;
    const page = hasMore ? rows.slice(0, PULL_LIMIT) : rows;
    const cursor = page.length ? page[page.length - 1].updated_seq : since;
    return json({
      seq: cursor,
      hasMore: hasMore,
      role: role,
      caps: caps,   // v251：客户端按实际能力（含本账自定义模板）门控 UI 与推送，不再只看角色名
      records: page.map(r => ({
        mod: r.mod, id: r.id, version: r.version, deleted: !!r.deleted,
        seq: r.updated_seq, data: r.deleted ? null : safeParse(r.data)
      }))
    });
  }

  // 提交增量
  if (rest === 'apply' && req.method === 'POST') {
    // 这里只拦「一点写权限都没有的人」；具体到某个模块能不能写，在下面逐条判
    if (!caps || !caps.write) return json({ error: '没有写法权限' }, 403);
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

    /* v247：先读这本账当前的账套级配置（关账状态在 closings、allowClosedEdit 在 settings）。
       同一批里先改配置再改单据（比如先关账、后面跟一张补单）按发生顺序判，所以每应用一条
       __book 记录就更新内存里的 bookCfg —— 不用每条都再查库。 */
    const cfgRows = await qAll(env, 'SELECT id, data, deleted FROM records WHERE book_id=? AND mod=?',
      bookId, BOOK_CFG_MOD);
    const bookCfg = {};
    cfgRows.forEach(function (r) { if (!r.deleted) bookCfg[r.id] = safeParse(r.data); });

    for (const op of ops) {
      const mod = String(op.mod || '');
      const id = String(op.id || '');
      const action = String(op.action || 'update');
      if (!mod || !id) { conflicts.push({ mod, id, reason: 'bad op' }); continue; }
      if (!can(caps, 'write', mod)) { conflicts.push({ mod, id, reason: 'no-permission' }); continue; }
      if (mod === BOOK_CFG_MOD && BOOK_CFG_IDS.indexOf(id) < 0) { conflicts.push({ mod, id, reason: 'bad-config' }); continue; }

      const cur = await qFirst(env,
        'SELECT data, version, deleted, updated_seq, updated_by FROM records WHERE book_id=? AND mod=? AND id=?',
        bookId, mod, id);

      /* v247 关账月锁：别人在另一台设备上关掉的月份，不能再从这里改。
         以前关账只是本机 UI 的 guardClosed，换一台设备（或直接调接口）就能改已关账月份。
         现在按「新月份 + 旧月份」两个都查：改到关账月、从关账月挪走、删掉关账月里的单，全部拒收。
         __book 本身不受关账限制（否则关了账就没法再关/解锁了）。 */
      if (mod !== BOOK_CFG_MOD) {
        const closed = closedMonthsOf(bookCfg);
        if (closed) {
          const oldData = cur && !cur.deleted ? safeParse(cur.data) : null;
          const om = cfgMonthOf(oldData);
          const nm = action === 'delete' ? '' : cfgMonthOf(op.data);
          const hit = (nm && closed[nm]) ? nm : ((om && closed[om]) ? om : '');
          if (hit) {
            conflicts.push({
              mod, id, reason: 'closed', month: hit,
              version: cur && !cur.deleted ? cur.version : null, data: oldData
            });
            continue;
          }
        }
      }
      /* 成功应用一条 __book 之后把这台「内存里的配置」也跟着改掉，后面的单按新配置判 */
      const rememberCfg = function () {
        if (mod !== BOOK_CFG_MOD) return;
        if (action === 'delete') delete bookCfg[id];
        else bookCfg[id] = op.data == null ? {} : op.data;
      };

      if (action === 'create') {
        /* v247：带 data —— 客户端建账套配置（__book）撞上已存在时，要以云端这份为准写回本机 */
        if (cur && !cur.deleted) { conflicts.push({ mod, id, reason: 'exists', version: cur.version, data: safeParse(cur.data) }); continue; }
        seq += 1;
        const payload = JSON.stringify(op.data == null ? {} : op.data);
        if (byteLen(payload) > MAX_BODY) { seq -= 1; conflicts.push({ mod, id, reason: 'too-large' }); continue; }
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
        rememberCfg();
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
        if (byteLen(payload) > MAX_BODY) { conflicts.push({ mod, id, reason: 'too-large' }); continue; }
        seq += 1;
        const n = await qRun(env,
          'UPDATE records SET data=?, version=version+1, deleted=0, updated_seq=?, updated_at=?, updated_by=? ' +
          'WHERE book_id=? AND mod=? AND id=? AND version=? AND deleted=0',
          payload, seq, nowISO(), me.uid, bookId, mod, id, expect);
        if (!n) { seq -= 1; conflicts.push({ mod, id, reason: 'race' }); continue; }
        await audit(env, bookId, me.uid, 'update', mod, id, safeParse(cur.data), safeParse(payload), meta);
        applied.push({ mod, id, version: expect + 1, seq });
        rememberCfg();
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
        rememberCfg();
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
    if (!can(caps, 'audit')) return json({ error: '没有看审计的权限' }, 403);
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const uid = url.searchParams.get('uid') || '';
    const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '200', 10) || 200, 1000));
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
    /* v247：快照是「给整本账留个底」，只能是能看全本的人做（所有者 / 会计）。
       以前只判 write —— 出纳能先 POST 一份、再 GET 走，v244 对出纳的「只看资金流水」就被绕过了。 */
    if (!caps || !caps.write || readModsOf(caps) !== null) return json({ error: '没有权限' }, 403);
    const r = await takeSnapshot(env, bookId, me.uid, meta);
    if (!r.ok) return json({ error: '这本账太大，单条快照存不下，请用「导出」备份', bytes: r.bytes }, 413);
    return json({ ok: true, at: r.at, bytes: r.bytes, count: r.count });
  }

  if (rest === 'snapshots' && req.method === 'GET') {
    if (readModsOf(caps) !== null) return json({ error: '没有权限' }, 403);
    const rows = await qAll(env, 'SELECT id,at,bytes FROM snapshots WHERE book_id = ? ORDER BY id DESC', bookId);
    return json({ snapshots: rows });
  }

  const ms = /^snapshots\/(\d+)$/.exec(rest);
  if (ms && req.method === 'GET') {
    if (readModsOf(caps) !== null) return json({ error: '没有权限' }, 403);
    const row = await qFirst(env, 'SELECT at,bytes,data FROM snapshots WHERE book_id = ? AND id = ?', bookId, parseInt(ms[1], 10));
    if (!row) return json({ error: '没有这份快照' }, 404);
    return json({ at: row.at, bytes: row.bytes, data: safeParse(row.data) });
  }

  // 成员
  if (rest === 'members') {
    if (req.method === 'GET') {
      // v250：谁能看名单 = 能读「全部模块」的人（会计 / 所有者 / 超级管理员 / 只读），
      // 出纳只看得到资金流水，看不到团队名单。readModsOf 返回 null 即「全模块可读」。
      // 邮箱是个人信息，只有所有者 / 超级管理员看得到。
      if (readModsOf(caps) !== null) return json({ error: '没有权限' }, 403);
      const showEmail = can(caps, 'admin');
      const rows = await qAll(env,
        'SELECT m.uid, m.role, m.added_at, u.email, u.name FROM members m JOIN users u ON u.uid = m.uid WHERE m.book_id = ? ORDER BY m.added_at',
        bookId);
      return json({ members: rows.map(function (r) {
        return showEmail ? r : { uid: r.uid, role: r.role, added_at: r.added_at };
      }) });
    }
    if (req.method === 'POST') {
      if (!can(caps, 'admin')) return json({ error: '只有账本所有者 / 超级管理员能加人' }, 403);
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
    if (!can(caps, 'admin')) return json({ error: '只有账本所有者 / 超级管理员能移除成员' }, 403);
    const target = md[1];
    if (target === me.uid) return json({ error: '不能移除自己' }, 400);
    // v250：所有者是这本账的法律锚点，超级管理员也不能动 —— 想换所有者走「转让」
    const ownerRow = await qFirst(env, 'SELECT owner_uid AS uid FROM books WHERE id = ?', bookId);
    if (ownerRow && target === ownerRow.uid) return json({ error: '不能移除所有者，想换人请用「转让」' }, 400);
    const before = await qFirst(env, 'SELECT role FROM members WHERE book_id=? AND uid=?', bookId, target);
    if (!before) return json({ error: '不是成员' }, 404);
    await qRun(env, 'DELETE FROM members WHERE book_id=? AND uid=?', bookId, target);
    await audit(env, bookId, me.uid, 'member.remove', null, target, { role: before.role }, null, meta);
    return json({ ok: true });
  }

  /* v244：改角色（PATCH members/:uid { role }） */
  if (md && req.method === 'PATCH') {
    if (!can(caps, 'admin')) return json({ error: '只有账本所有者 / 超级管理员能改角色' }, 403);
    const target = md[1];
    if (target === me.uid) return json({ error: '不能改自己的角色' }, 400);
    // v250：所有者的角色不能在这里改 —— 想换所有者走「转让」
    const ownerRow = await qFirst(env, 'SELECT owner_uid AS uid FROM books WHERE id = ?', bookId);
    if (ownerRow && target === ownerRow.uid) return json({ error: '所有者的角色不能改，想换人请用「转让」' }, 400);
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
    // v250：转让是所有权操作 —— 只有所有者能做。超级管理员管得了成员，管不了这本账是谁的。
    if (!can(caps, 'owner')) return json({ error: '只有账本所有者能转让' }, 403);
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

  // ── v250：角色能力模板可自定义（GET 列 / PATCH 改） ──────────────────────────
  if (rest === 'roles') {
    if (req.method === 'GET') {
      // 列自己在这本账里的角色模板：谁都能看（连出纳也该知道自己能看哪些模块）
      // v251：roleCaps 只给能力位，这里补上 role / customized，否则前端列表全是 undefined
      const rows = await qAll(env, 'SELECT * FROM book_roles WHERE book_id = ?', bookId);
      const byRole = {};
      rows.forEach(function (x) { byRole[x.role] = x; });
      const out = [];
      for (const r of Object.keys(ROLES)) {
        const caps = await roleCaps(env, bookId, r);
        out.push(Object.assign({ role: r, customized: !!(byRole[r] && byRole[r].customized) }, caps));
      }
      return json({ roles: out });
    }
    if (req.method === 'PATCH') {
      // 改的是「角色模板」，影响所有担任这个角色的人 —— 只有所有者 / 超级管理员能改
      if (!can(caps, 'admin')) return json({ error: '只有账本所有者 / 超级管理员能改角色权限' }, 400);
      const b = await readJson(req);
      if (b.err) return json({ error: b.err }, 400);
      const v = b.v || {};
      const want = String(v.role || '');
      if (!ROLES[want]) return json({ error: '角色不存在' }, 400);
      if (want === 'owner') return json({ error: '所有者的权限不能改（所有权只有转让一条路）' }, 400);
      if (v.owner) return json({ error: '所有权不能在这里给 —— 走「转让」' }, 400);
      // v251：PATCH 按「给的字段才改」算 —— 漏传的能力位沿用当前值，别被 v.read ? 1 : 0 一把清零
      const cur = await roleCaps(env, bookId, want);
      const pick = function (k, curVal) { return v[k] === undefined ? (curVal ? 1 : 0) : (v[k] ? 1 : 0); };
      const nRead = pick('read', cur.read), nWrite = pick('write', cur.write);
      const nAudit = pick('audit', cur.audit), nAdmin = pick('admin', cur.admin);
      const nMods = v.mods === undefined ? cur.mods : normMods(v.mods, cur.mods);
      const nReadMods = v.readMods === undefined ? cur.readMods : normMods(v.readMods, cur.readMods);
      // customized 没给就沿用「现在是否自定义」—— 否则只改一个能力位会把整份模板删掉
      const row0 = await qFirst(env, 'SELECT customized FROM book_roles WHERE book_id=? AND role=?', bookId, want);
      const isCustom = v.customized === undefined ? !!(row0 && row0.customized) : !!v.customized;
      // 别把自己锁在外面：改的是模板，影响所有担任这个角色的人，包括自己
      if (isCustom && want === role && (!nRead || !nWrite)) {
        return json({ error: '不能把自己的读/写权限关掉，否则立即上不去这本账' }, 400);
      }
      if (isCustom) {
        await qRun(env,
          'INSERT INTO book_roles (book_id,role,customized,read,write,mods,audit,admin,owner,readMods) ' +
          'VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(book_id,role) DO UPDATE SET ' +
          'customized=excluded.customized,read=excluded.read,write=excluded.write,mods=excluded.mods,' +
          'audit=excluded.audit,admin=excluded.admin,owner=0,readMods=excluded.readMods',
          bookId, want, 1, nRead, nWrite, JSON.stringify(nMods), nAudit, nAdmin, 0, JSON.stringify(nReadMods));
      } else {
        await qRun(env, 'DELETE FROM book_roles WHERE book_id=? AND role=?', bookId, want);
      }
      await audit(env, bookId, me.uid, 'role.template', null, null, null, { role: want, caps: v }, meta);
      return json({ ok: true, role: want, customized: isCustom,
        caps: Object.assign({ role: want }, await roleCaps(env, bookId, want)) });
    }
  }

  return json({ error: 'not found' }, 404);
}

// ── v245：快照（手动 + 每日定时共用同一份逻辑）──────────────────────────────
/* 保留份数：默认每本账留最近 40 份（每日一份够一个月 + 手动留的几份）。D1 免费额度有限，
   不设上限迟早撑满；要更长的历史请「导出 JSON」存网盘，不要指望这里的快照当归档。 */
function snapshotKeep(env) {
  const n = parseInt((env && env.SNAPSHOT_KEEP) || '40', 10);
  return Number.isFinite(n) && n > 0 ? n : 40;
}

async function takeSnapshot(env, bookId, uid, meta) {
  const rows = await qAll(env,
    'SELECT mod,id,data,version,deleted FROM records WHERE book_id = ? AND deleted = 0', bookId);
  const at = nowISO();
  const payload = JSON.stringify({ book: bookId, at: at, count: rows.length, records: rows });
  if (byteLen(payload) > MAX_BODY) return { ok: false, bytes: byteLen(payload) };
  await qRun(env, 'INSERT INTO snapshots (book_id,at,bytes,data) VALUES (?,?,?,?)', bookId, at, payload.length, payload);
  await audit(env, bookId, uid, 'snapshot', null, null, null, { bytes: payload.length, count: rows.length, auto: uid === 'system' }, meta);
  // 只留最近 N 份：删掉「本账本里 id 比第 N 新还老」的那些
  const keep = snapshotKeep(env);
  const boundary = await qFirst(env,
    'SELECT id FROM snapshots WHERE book_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?', bookId, keep);
  if (boundary && boundary.id) {
    await qRun(env, 'DELETE FROM snapshots WHERE book_id = ? AND id <= ?', bookId, boundary.id);
  }
  return { ok: true, at: at, bytes: payload.length, count: rows.length };
}

/* 定时任务用：没有任何人登录，所以 uid 记 'system'（审计里一眼能看出是自动快照）。 */
async function cronSnapshot(env, bookId) {
  return await takeSnapshot(env, bookId, 'system', { ip: 'cron', ua: 'scheduled' });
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
    if (byteLen(body) > MAX_BODY) return json({ error: 'too large', max: MAX_BODY }, 413);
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
  if (byteLen(raw) > 4 * MAX_BODY) return { err: '请求体太大' };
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
      return json({ error: '服务器内部错误，请稍后再试（错误码 ' + rid + '）', rid },
        500, corsHeaders(req.headers.get('origin'), env));
    }
  },

  /* v245：每日定时快照（wrangler.toml 的 [triggers] crons，UTC 18:10 = 北京 02:10）。
     为什么放服务端：客户端要人开着浏览器才会存快照；服务端 cron 是「哪怕没人用也每天留一份底」。
     每本账各存一份，超过保留天数/份数的老快照自动清掉（D1 免费额度有限）。 */
  async scheduled(event, env, ctx) {
    const job = (async () => {
      let books = [];
      try {
        books = await qAll(env, 'SELECT id, name FROM books ORDER BY created_at');
      } catch (e) {
        try { console.error('[cron] 读账本失败 ' + (e && e.stack ? e.stack : e)); } catch (x) { }
        return;
      }
      const out = { at: nowISO(), books: books.length, ok: 0, failed: 0, skipped: 0 };
      for (const b of books) {
        try {
          const r = await cronSnapshot(env, b.id);
          if (r.ok) out.ok++; else out.skipped++;
        } catch (e) {
          out.failed++;
          try { console.error('[cron] 快照失败 ' + b.id + ' ' + (e && e.stack ? e.stack : e)); } catch (x) { }
        }
      }
      try { console.log('[cron] 每日快照 ' + JSON.stringify(out)); } catch (x) { }
    })();
    // ctx.waitUntil 让 Worker 在响应后继续跑完；本机 selftest 没有 ctx，就直接等
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(job);
    else await job;
  }
};
