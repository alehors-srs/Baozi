// Общий SW. prepare_site.py подставляет версию и полный список скриптов.
const BUILD_VERSION = '__SITE_BUILD__';
const SCOPE = self.registration.scope;
const CACHE_PREFIX = 'chinese-trainer:' + SCOPE + ':';
const CACHE_NAME = CACHE_PREFIX + BUILD_VERSION;
const JAVASCRIPT_FILES = /* __SITE_JAVASCRIPT__ */ [];
const HSK_REFERENCE = 'data/hsk-vocab.json';
const INDEX_URL = new URL('index.html', SCOPE).href;
const READY_URL = new URL('sw.js?complete=' + BUILD_VERSION, SCOPE).href;
const FILES = [
  'index.html', ...JAVASCRIPT_FILES, HSK_REFERENCE,
  ...['app.css', 'manifest.json'].map(file => file + '?v=' + BUILD_VERSION),
  'fonts/ReggaeOne-Regular.woff2', 'images/background.jpg',
  'images/favicon_16.png', 'images/favicon_32.png', 'images/favicon_48.ico',
  'images/favicon_512.png', 'images/apple-touch-icon.png'
];
const JAVASCRIPT_URLS = JAVASCRIPT_FILES.map(path => new URL(path, SCOPE).href);
const CORE_URLS = new Set(FILES.map(path => new URL(path, SCOPE).href));

async function findPreviousRelease(names) {
  for (const name of [...names].reverse()) {
    if (name === CACHE_NAME || !name.startsWith(CACHE_PREFIX)) continue;
    const version = name.slice(CACHE_PREFIX.length);
    if (!/^[a-f0-9]{20}$/.test(version)) continue;
    const options = { cacheName: name };
    if (await caches.match(new URL('sw.js?complete=' + version, SCOPE).href, options)) return name;
    // The pre-module worker did not write a completion marker.
    const oldEntry = new URL('app.js?v=' + version, SCOPE).href;
    if (await caches.match(oldEntry, options) && await caches.match(INDEX_URL, options)) return name;
  }
}

function isPreviousReleaseRequest(url) {
  const relative = url.href.slice(SCOPE.length);
  return /^assets\/[a-f0-9]{20}\/(?:[a-z0-9.-]+\/)*[a-z0-9.-]+\.js$/.test(relative) ||
    /^assets\/[a-f0-9]{20}\/data\/hsk-vocab\.json$/.test(relative) ||
    /^(?:app\.js|sentences\.js|site-config\.js|words\.js|names\.js|app\.css|manifest\.json)\?v=[a-f0-9]{20}$/.test(relative);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll([...CORE_URLS].map(url => new Request(url, { cache: 'reload' })));
    const html = await cache.match(INDEX_URL);
    if (!html || !(await html.text()).includes('<meta name="trainer-build" content="' + BUILD_VERSION + '">')) {
      throw new Error('The cached HTML does not match the service worker build');
    }
    for (const url of JAVASCRIPT_URLS) {
      const response = await cache.match(url);
      const contentType = response?.headers.get('Content-Type') || '';
      if (!/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/i.test(contentType)) {
        throw new Error('Invalid JavaScript MIME type: ' + url);
      }
    }
    const reference = await cache.match(new URL(HSK_REFERENCE, SCOPE).href);
    if (!/^application\/json(?:\s*;|$)/i.test(reference?.headers.get('Content-Type') || '')) {
      throw new Error('Invalid HSK reference MIME type');
    }
    await cache.put(READY_URL, new Response());
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    // Retain one complete older release for requests in flight during controllerchange.
    const previous = await findPreviousRelease(names);
    const isBaozi = new URL(SCOPE).pathname === '/Baozi/';
    await Promise.all(names.filter(name =>
      (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME && name !== previous) ||
      (isBaozi && name === 'baozi-v2-reggae')
    ).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(SCOPE)) return;
  if (event.request.mode === 'navigate') {
    // Serve only the HTML that belongs to the active build.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      return await cache.match(INDEX_URL) || fetch(event.request);
    })());
    return;
  }
  if (CORE_URLS.has(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    })());
  } else if (isPreviousReleaseRequest(url)) {
    event.respondWith((async () => {
      const previous = await findPreviousRelease(await caches.keys());
      const cached = previous && await caches.match(event.request, { cacheName: previous });
      return cached || fetch(event.request);
    })());
  }
});
