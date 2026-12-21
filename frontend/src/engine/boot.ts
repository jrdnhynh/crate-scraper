/**
 * Decide how this copy of Crate Scraper runs:
 *  - "server": the page was opened from the Python server (start.bat / Docker), which answers /api itself.
 *  - "browser": a plain website (e.g. on Vercel) or the desktop app. Everything runs in this page,
 *    and a service worker (public/sw.js) routes /api requests here.
 */
export type EngineMode = 'server' | 'browser'

export async function boot(): Promise<EngineMode> {
  const sw = navigator.serviceWorker
  if (!sw?.controller) {
    try {
      const r = await fetch('/api/health', { cache: 'no-store' })
      const body = r.ok && (r.headers.get('content-type') || '').includes('json') ? await r.json() : null
      if (body && body.engine !== 'browser') {
        // A real server: make sure no old service worker gets in its way.
        for (const reg of (await sw?.getRegistrations()) ?? []) await reg.unregister()
        return 'server'
      }
    } catch {
      /* no server */
    }
  }
  if (!sw) throw new Error('This browser is too old for Crate Scraper. Use a recent Chrome, Edge or Firefox.')

  const { handle, startBackend } = await import('./backend')
  sw.addEventListener('message', async (e: MessageEvent) => {
    if (e.data?.type !== 'crate-api') return
    const port = e.ports[0]
    const res = await handle(e.data.req)
    port.postMessage(res)
  })
  sw.startMessages?.()
  await sw.register('/sw.js', { scope: '/' })
  if (!sw.controller) {
    await new Promise<void>((resolve) => {
      sw.addEventListener('controllerchange', () => resolve(), { once: true })
      setTimeout(resolve, 4000)
    })
    if (!sw.controller) {
      // First visit in some browsers: the worker takes over after one reload.
      location.reload()
      await new Promise(() => {})
    }
  }
  await startBackend()
  return 'browser'
}
