const scope = new URL(self.registration.scope)
const prefix = 'craftlog-shell:' + scope.pathname + ':'
const current = prefix + VERSION
const files = new Set(FILES.map(file => new URL(file, scope).href))
const index = new URL('index.html', scope).href
const connect = new URL('connect.html', scope).href
const entryPoints = new Map([[scope.pathname, index], [new URL(index).pathname, index], [new URL(connect).pathname, connect]])

self.addEventListener('notificationclick', event => {
  if (!event.notification.tag.startsWith('craftlog-')) return
  event.notification.close()
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window' })
    const app = windows.find(client => client.url.startsWith(scope.href))
    return app ? app.focus() : self.clients.openWindow(scope.href)
  })())
})

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(current)
    await cache.addAll([...files].map(url => new Request(url, { cache: 'reload', credentials: 'omit' })))
    // Open tabs keep their current UI. The next navigation can use the new bundle.
    await self.skipWaiting()
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== current).map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})
async function openPage(request, fallback) {
  try {
    const response = await fetch(request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) })
    if (response.ok) return response
  } catch { /* Offline or slow connection: use the complete, preloaded build. */ }
  const cache = await caches.open(current)
  return (await cache.match(fallback)) ?? Response.error()
}

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== scope.origin || request.headers.has('Authorization')) return
  const fallback = entryPoints.get(url.pathname)
  if (request.mode === 'navigate' && fallback) {
    event.respondWith(openPage(request, fallback))
  } else if (files.has(url.href)) {
    event.respondWith(caches.open(current).then(async cache => (await cache.match(url.href)) ?? fetch(request)))
  }
})
