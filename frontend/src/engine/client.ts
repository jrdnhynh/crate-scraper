/** Main-thread handle on the engine worker. */
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void }

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()
let onProgress: ((jobId: string, pct: number, step: string) => void) | null = null

function get(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e) => {
    const m = e.data
    if (m.type === 'progress') {
      if (m.jobId) onProgress?.(m.jobId, m.pct, m.step)
      return
    }
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    if (m.ok) p.resolve(m.result)
    else p.reject(new Error(m.error))
  }
  worker.onerror = (e) => {
    const err = new Error(`The Crate Scraper engine stopped (${e.message || 'out of memory?'}). Refresh the page and try again.`)
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

export function call<T>(type: string, args: object = {}, transfer: Transferable[] = []): Promise<T> {
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    get().postMessage({ id, type, ...args }, transfer)
  })
}

export function setProgressHandler(fn: (jobId: string, pct: number, step: string) => void) {
  onProgress = fn
}

/** Start loading Python in the background so the first song doesn't wait for it. */
export function warmUp() {
  call('init').catch((e) => console.warn('engine warm-up failed', e))
}
