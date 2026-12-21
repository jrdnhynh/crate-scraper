/*
 * Crate Scraper service worker (browser version).
 *
 * The app talks to "/api/..." as if a server were there. This worker catches those requests
 * and hands them to the open Crate Scraper page, which does the work itself (src/engine/backend.ts)
 * and stores kits in the browser. Nothing is sent over the internet.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

async function pickClient(event) {
  if (event.clientId) {
    const c = await self.clients.get(event.clientId)
    if (c) return c
  }
  const all = await self.clients.matchAll({ type: 'window' })
  return all.find((c) => c.focused) || all.find((c) => c.visibilityState === 'visible') || all[0] || null
}

async function forward(event) {
  const req = event.request
  const url = new URL(req.url)
  const msg = { method: req.method, path: url.pathname, search: url.search, range: req.headers.get('range') }
  if (req.method === 'POST' || req.method === 'PUT') {
    const type = req.headers.get('content-type') || ''
    if (type.includes('multipart/form-data')) msg.file = (await req.formData()).get('file')
    else {
      const text = await req.text()
      msg.json = text ? JSON.parse(text) : null
    }
  }
  const client = await pickClient(event)
  if (!client) return new Response(JSON.stringify({ detail: 'Open Crate Scraper in a tab first.' }), { status: 503 })
  const res = await new Promise((resolve) => {
    const ch = new MessageChannel()
    ch.port1.onmessage = (e) => resolve(e.data)
    client.postMessage({ type: 'crate-api', req: msg }, [ch.port2])
  })
  return new Response(res.body ?? null, { status: res.status, headers: res.headers || {} })
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) event.respondWith(forward(event))
})
