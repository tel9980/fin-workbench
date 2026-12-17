/**
 * 财务工作台 · 云备份 Worker（Cloudflare 免费空间）
 *
 * 端到端加密：浏览器端用「同步码」派生 AES-GCM 密钥，先在本地加密再上传；
 * 这里只存密文（Base64 字符串）—— 服务端没有任何办法看账，也意味着同步码丢了谁都救不回。
 *
 * 端点（除 /health 外都要 `Authorization: Bearer <token>`，token 是客户端从同步码派生的）：
 *   PUT  /v1/backup   body = Base64 密文；按 token 的 SHA-256 存一份「最新」
 *   GET  /v1/backup   → { cipher, size, updatedAt }
 *   GET  /v1/meta     → { size, updatedAt }
 *   GET  /health      → { ok: true }
 *
 * 存储：D1（免费额度 5GB 总量 · 500 万行读/天 · 10 万行写/天），单行上限 2,000,000 字节。
 * 为什么是 D1 不是 R2：建库即有、免费、SQL 好删好查；R2 要另外开通（账号里还没开）。
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400'
};

// D1 单行上限 2,000,000 字节，留点余量
const MAX_BODY = 1900000;

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS }
  });
}

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  let out = '';
  const u8 = new Uint8Array(buf);
  for (let i = 0; i < u8.length; i++) out += u8[i].toString(16).padStart(2, '0');
  return out;
}

export async function handle(req, env) {
  const url = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (url.pathname === '/health') return json({ ok: true });

  if (url.pathname !== '/v1/backup' && url.pathname !== '/v1/meta') return json({ error: 'not found' }, 404);

  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
  const token = m ? m[1] : '';
  if (token.length < 16 || token.length > 200) return json({ error: 'missing or bad token' }, 401);
  const k = await sha256hex(token);

  if (url.pathname === '/v1/meta' && req.method === 'GET') {
    const row = await env.DB.prepare('SELECT size, updated_at FROM backups WHERE k = ?').bind(k).first();
    if (!row) return json({ error: 'no backup' }, 404);
    return json({ size: row.size, updatedAt: row.updated_at });
  }

  if (url.pathname === '/v1/backup' && req.method === 'PUT') {
    const body = (await req.text()).trim();
    if (!body) return json({ error: 'empty body' }, 400);
    if (body.length > MAX_BODY) return json({ error: 'too large', max: MAX_BODY }, 413);
    const at = new Date().toISOString();
    await env.DB.prepare(
      'INSERT INTO backups (k, blob, size, updated_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT(k) DO UPDATE SET blob = excluded.blob, size = excluded.size, updated_at = excluded.updated_at'
    ).bind(k, body, body.length, at).run();
    return json({ ok: true, size: body.length, updatedAt: at });
  }

  if (url.pathname === '/v1/backup' && req.method === 'GET') {
    const row = await env.DB.prepare('SELECT blob, size, updated_at FROM backups WHERE k = ?').bind(k).first();
    if (!row) return json({ error: 'no backup' }, 404);
    return json({ cipher: row.blob, size: row.size, updatedAt: row.updated_at });
  }

  return json({ error: 'method not allowed' }, 405);
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      return json({ error: 'internal error: ' + (e && e.message ? e.message : String(e)) }, 500);
    }
  }
};
