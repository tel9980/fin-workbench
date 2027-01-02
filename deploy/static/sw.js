/* 财务工作台 Service Worker
 * 策略：页面导航走「网络优先，断网回缓存」；其余同源静态资源走「缓存优先」。
 * 每次发版改 CACHE 版本号即可让旧缓存自动清掉。
 *
 * 注意：Cloudflare 会对响应做 zstd/br 压缩，浏览器缓存的 Response 若仍带
 * content-encoding 头，回放时会解码失败（表现为断网刷新 net::ERR_FAILED）。
 * 所以写缓存前一律「解包 + 去掉编码头」，存原始字节。 */
const CACHE = 'finwb-v293.0.0';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon.svg', './使用说明.md', './docs/上手指南_从新建账套到全年账.md', './docs/岗位手册_财务专用.md', './docs/岗位手册_应收.md', './docs/岗位手册_财务分析.md'];

async function strip(res) {
  if (!res) return res;
  try {
    const buf = await res.clone().arrayBuffer();
    const h = new Headers(res.headers);
    h.delete('content-encoding');
    h.delete('content-length');
    h.delete('transfer-encoding');
    return new Response(buf, { status: res.status, statusText: res.statusText, headers: h });
  } catch (e) { return res; }
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(ASSETS.map(async (u) => {
      try {
        const res = await fetch(new Request(u, { cache: 'reload' }));
        if (res && res.ok) await c.put(u, await strip(res));
      } catch (err) { /* 单个资源失败不影响安装 */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          const c = await caches.open(CACHE);
          c.put('./index.html', await strip(res)).catch(() => { });
        }
        return res;
      } catch (err) {
        const c = await caches.open(CACHE);
        const hit = (await c.match('./index.html')) || (await c.match('./'));
        if (hit) return hit;
        return new Response('离线，且本地还没有缓存页面。请联网打开一次。', {
          status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok) c.put(req, await strip(res)).catch(() => { });
      return res;
    } catch (err) {
      return new Response('', { status: 504 });
    }
  })());
});
