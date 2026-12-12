const scope = new URL(self.registration.scope)
const prefix = 'craftlog-shell:' + scope.pathname + ':'
const current = prefix + VERSION
const files = new Set(FILES.map(file => new URL(file, scope).href))
const index = new URL('index.html', scope).href

self.addEventListener('install', event => {
  event.waitUntil(caches.open(current).then(cache => cache.addAll([...files].map(url =>
    new Request(url, { cache: 'reload', credentials: 'omit' })))))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== current).map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== scope.origin || request.headers.has('Authorization')) return
  if (request.mode === 'navigate' && (url.pathname === scope.pathname || url.pathname === new URL(index).pathname)) {
    event.respondWith(caches.open(current).then(async cache => (await cache.match(index)) ?? fetch(request)))
  } else if (files.has(url.href)) {
    event.respondWith(caches.open(current).then(async cache => (await cache.match(url.href)) ?? fetch(request)))
  }
})
