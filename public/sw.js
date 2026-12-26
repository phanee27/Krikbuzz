// Development uses push only. The production build prepends the offline asset list.
const build = self.build
self.addEventListener('install', (event) => {
  if (build) event.waitUntil(caches.open(build.name).then((cache) => cache.addAll(build.paths)))
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('krikbuzz-shell-') && key !== build?.name) await caches.delete(key)
      }
      await self.clients.claim()
    })(),
  )
})

if (build) {
  self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== self.location.origin) return
    const home =
      request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')
    if (!home && !build.paths.includes(url.pathname)) return
    event.respondWith(
      (async () => {
        const cache = await caches.open(build.name)
        if (home) {
          try {
            const response = await fetch(request)
            if (response.ok) return response
          } catch {
            // A navigation while offline uses the HTML and assets from the same build.
          }
          return (await cache.match('/index.html')) || Response.error()
        }
        return (await cache.match(url.pathname)) || fetch(request)
      })(),
    )
  })
}

self.addEventListener('push', (event) => {
  const wicket = event.data?.json()
  if (!wicket?.title || !wicket.body) return
  event.waitUntil(
    self.registration.showNotification(wicket.title, {
      body: wicket.body,
      icon: '/icon-192.png',
      tag: 'wicket-' + wicket.seq,
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const match = tabs.find((tab) => new URL(tab.url).pathname === '/')
      if (match) await match.focus()
      else await self.clients.openWindow('/')
    })(),
  )
})
