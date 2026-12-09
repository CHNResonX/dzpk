const CACHE_NAME = 'dzpk-mobile-shell-v2'
const SHELL = ['/', '/manifest.webmanifest', '/chn.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('dzpk-mobile-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

/** 只缓存完整、同源的 200 响应；206（range）和 opaque 响应放不进 cache。 */
function canCache(response) {
  return Boolean(response) && response.ok && response.status === 200 && response.type === 'basic'
}

/**
 * clone() 必须在把 response 交给页面之前同步调用。
 * 之前写在 caches.open().then() 里是异步的，等它执行时 body 已被页面读取，
 * 就会抛 “Failed to execute 'clone' on 'Response': Response body is already used”。
 */
function cacheWrite(event, request, response) {
  if (!canCache(response)) return
  let copy
  try {
    copy = response.clone()
  } catch {
    return
  }
  const done = caches
    .open(CACHE_NAME)
    .then((cache) => cache.put(request, copy))
    .catch(() => {})
  try {
    event.waitUntil(done)
  } catch {
    // 事件生命周期已结束：让写入自己跑完即可，不影响页面响应。
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          cacheWrite(event, '/', response)
          return response
        })
        .catch(async () => (await caches.match(request)) || (await caches.match('/'))),
    )
    return
  }

  if (url.pathname === '/manifest.webmanifest' || url.pathname === '/chn.png' || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached
        return fetch(request).then((response) => {
          cacheWrite(event, request, response)
          return response
        })
      }),
    )
  }
})
