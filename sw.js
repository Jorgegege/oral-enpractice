/* Oral 离线缓存 Service Worker
 * 策略：
 *  - 页面外壳 / 每日数据：network-first（有网拿最新，断网回缓存）
 *  - 静态资源（JS/图片/图标/worker）：stale-while-revalidate（秒开 + 后台更新）
 *  - 跨域请求（在线音源、hf-mirror 模型）：不拦截，交给浏览器/transformers.js 自己的缓存
 * 注意：模型文件很大且由 transformers.js 缓存，不在此预缓存列表内。
 */
const CACHE = 'oral-offline-v1';
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './assets/tab-avatar.png',
  './assets/avatar-default.png',
  './assets/logo.jpg',
  './assets/tab-home.png', './assets/tab-home-line.png',
  './assets/tab-library.png', './assets/tab-library-line.png',
  './assets/tab-review.png', './assets/tab-review-line.png',
  './assets/tab-more.png', './assets/tab-more-line.png',
  './assets/kokoro.web.js',
  './assets/asr-worker.js',
  './assets/tts-worker.js',
  './assets/tts-lite-worker.js',
  './data/corpus.json',
  './data/words.json',
  './data/words-extra.json',
  './data/served.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(PRECACHE.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k.indexOf('oral-offline-') === 0).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isOurOrigin(url) {
  try { return new URL(url).origin === self.location.origin; } catch (e) { return false; }
}

async function networkFirst(req, timeout) {
  const cache = await caches.open(CACHE);
  const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeout || 3000) : null;
  try {
    const res = await fetch(req, ctrl ? { signal: ctrl.signal } : {});
    if (timer) clearTimeout(timer);
    if (res && res.ok) { try { cache.put(req, res.clone()); } catch (e) {} }
    return res;
  } catch (err) {
    if (timer) clearTimeout(timer);
    const hit = await cache.match(req, { ignoreSearch: true }) || await cache.match('./index.html');
    return hit || Response.error();
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req).then(res => {
    if (res && res.ok) { try { cache.put(req, res.clone()); } catch (e) {} }
    return res;
  }).catch(() => null);
  if (hit) return hit;
  const res = await net;
  return res || Response.error();
}

// 推理引擎的 JS 库从 CDN 加载，缓存下来以保证离线时 worker 能启动（模型本身仍由 transformers.js 缓存）
function isEngineCdn(url) {
  return /^https:\/\/(esm\.sh|cdn\.jsdelivr\.net)\//.test(url.href) && /transformers|kokoro/.test(url.href);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!isOurOrigin(url)) {
    if (isEngineCdn(url)) e.respondWith(staleWhileRevalidate(req));
    return;                                           // 其余跨域（在线音源 / hf-mirror 模型）交给浏览器与 transformers.js
  }
  if (/\/(data)\/.*\.json(\?|$)/.test(url.pathname + url.search) || /\/today-.*\.json/.test(url.pathname)) {
    e.respondWith(networkFirst(req, 3500));
    return;
  }
  if (req.mode === 'navigation' || url.pathname.endsWith('/') || /\.html?$/.test(url.pathname)) {
    e.respondWith(networkFirst(req, 3000));
    return;
  }
  e.respondWith(staleWhileRevalidate(req));
});

// 页面主动请求：确保网页外壳与词库已缓存，回执缓存条目数
self.addEventListener('message', e => {
  const msg = e.data;
  if (!msg || msg.type !== 'PRECACHE_WEB') return;
  const done = caches.open(CACHE)
    .then(c => Promise.all(PRECACHE.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => null))))
    .then(() => caches.open(CACHE))
    .then(c => c.keys().then(keys => ({ ok: true, count: keys.length })))
    .catch(err => ({ ok: false, error: String(err && err.message || err) }));
  if (e.source) done.then(r => e.source.postMessage({ type: 'PRECACHE_WEB_DONE', result: r }));
});
