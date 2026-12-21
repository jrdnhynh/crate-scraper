/*
 * The Crate Scraper "server", running inside the page. It answers the same /api routes as
 * backend/app/main.py (the service worker in public/sw.js forwards requests here), so the
 * rest of the app works unchanged. Heavy work goes to the engine worker.
 */
import { Zip, ZipPassThrough } from 'fflate'
import { call, setProgressHandler, warmUp } from './client'
import { PIPELINE_VERSION } from './config'
import { decodeToF32 } from './decode'
import * as store from './store'

export type ApiRequest = {
  method: string
  path: string
  search: string
  range?: string | null
  json?: any
  file?: File | null
}
export type ApiResponse = { status: number; headers?: Record<string, string>; body?: Blob | string | null }

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

const ALLOWED = ['.wav', '.flac', '.mp3', '.aiff', '.aif', '.m4a']
const MAX_UPLOAD_MB = 400
const SR = 44100

type Meta = Record<string, any>
const cache = new Map<string, Meta>()

// ---------- job storage (jobs.py) ----------

const jobDir = (id: string) => {
  if (!/^[a-f0-9]{12}$/.test(id)) throw new HttpError(404, "That song isn't in your history any more.")
  return `jobs/${id}`
}

async function load(id: string): Promise<Meta> {
  const hit = cache.get(id)
  if (hit) return hit
  const meta = await store.readJSON<Meta>(`${jobDir(id)}/meta.json`)
  if (!meta) throw new HttpError(404, "That song isn't in your history any more.")
  cache.set(id, meta)
  return meta
}

async function save(meta: Meta) {
  cache.set(meta.id, meta)
  await store.writeFile(`${jobDir(meta.id)}/meta.json`, JSON.stringify(meta))
}

async function update(id: string, fields: Meta, persist = true) {
  const meta = { ...(await load(id)), ...fields, updated_at: Date.now() / 1000 }
  if (persist) await save(meta)
  else cache.set(id, meta)
  return meta
}

async function listJobs(): Promise<Meta[]> {
  const ids = await store.listDirs('jobs')
  const out: Meta[] = []
  for (const id of ids) {
    try {
      // Another tab may be running a job: re-read finished-or-not metas from disk.
      const m = cache.get(id)
      if (m && (m.status === 'done' || m.status === 'error' || running === id)) out.push(m)
      else {
        const fresh = await store.readJSON<Meta>(`jobs/${id}/meta.json`)
        // Keep whichever copy is newer: this tab may have updated it while the file was read.
        const now = cache.get(id)
        const best = now && (running === id || (now.updated_at ?? 0) > (fresh?.updated_at ?? 0)) ? now : fresh
        if (best) {
          cache.set(id, best)
          out.push(best)
        }
      }
    } catch {
      /* skip broken entries */
    }
  }
  out.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
  return out
}

function songName(filename: string) {
  let stem = filename.replace(/\.[^.]+$/, '').replace(/^\s*\d{1,3}[\s._-]+/, '')
  const words = stem.match(/[A-Za-z0-9]+/g) ?? []
  stem = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('')
  return (stem || 'Song').slice(0, 40)
}

function displayTitle(filename: string) {
  const stem = filename.replace(/\.[^.]+$/, '').replace(/^\s*\d{1,3}[\s._-]+/, '')
  return stem.replace(/_/g, ' ').trim() || 'Untitled'
}

async function sha256(file: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function createJob(file: File): Promise<Meta> {
  const name = file.name || 'song'
  const ext = (name.match(/\.[^.]+$/)?.[0] ?? '').toLowerCase()
  if (!ALLOWED.includes(ext))
    throw new HttpError(400, `Crate Scraper can't open '${ext || 'this'}' files. Use WAV, FLAC, MP3, AIFF or M4A.`)
  if (file.size > MAX_UPLOAD_MB * 1048576) throw new HttpError(413, `That file is bigger than ${MAX_UPLOAD_MB} MB.`)
  const digest = await sha256(file)
  const existing = (await listJobs()).find((m) => m.hash === digest && ['queued', 'running', 'done'].includes(m.status))
  if (existing) return existing

  const id = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('')
  await store.writeFile(`jobs/${id}/source${ext}`, file)
  const now = Date.now() / 1000
  const meta: Meta = {
    id,
    hash: digest,
    original_filename: name,
    source_file: `source${ext}`,
    title: displayTitle(name),
    song_name: songName(name),
    created_at: now,
    updated_at: now,
    status: 'queued',
    progress: 0,
    step: 'Waiting in line…',
    error: null,
    info: null,
    separation: null,
    samples: [],
  }
  await save(meta)
  kick()
  return meta
}

// ---------- the job queue ----------

let running: string | null = null
let draining = false
let lastPersist = 0

setProgressHandler((jobId, pct, step) => {
  const now = Date.now()
  const persist = now - lastPersist > 3000 // so other tabs see progress too
  if (persist) lastPersist = now
  void update(jobId, { progress: Math.round(pct * 10) / 10, step }, persist)
})

function kick() {
  if (draining) return
  draining = true
  const run = async () => {
    try {
      for (;;) {
        const next = (await listJobs()).reverse().find((m) => m.status === 'queued')
        if (!next) break
        await runJob(next.id)
      }
    } finally {
      draining = false
    }
  }
  // Only one tab processes songs at a time.
  if (navigator.locks) void navigator.locks.request('crate-scraper-engine', run)
  else void run()
}

async function fileBytes(path: string): Promise<Uint8Array | null> {
  const f = await store.readFile(path)
  return f ? new Uint8Array(await f.arrayBuffer()) : null
}

async function runJob(id: string) {
  const fresh = await store.readJSON<Meta>(`jobs/${id}/meta.json`)
  if (!fresh || fresh.status !== 'queued') return
  cache.set(id, fresh)
  const started = Date.now()
  running = id
  await update(id, { status: 'running', progress: 0, step: 'Reading your track…', error: null })
  try {
    const meta = await load(id)
    const files: { path: string; data: Uint8Array }[] = []
    const src = await store.readFile(`jobs/${id}/${meta.source_file}`)
    if (!src) throw new Error('The original song file is missing. Delete this kit and drop the song in again.')
    files.push({ path: 'source.f32', data: await decodeToF32(src) })
    // Stems from an earlier run are re-used (much faster), and sounds made in the editor are kept.
    const reuse = meta.separation?.method === 'demucs'
    for (const s of meta.samples ?? []) {
      if ((reuse && s.kind === 'stem') || s.user) {
        const data = await fileBytes(`jobs/${id}/kit/${s.path}`)
        if (data) files.push({ path: `kit/${s.path}`, data })
      }
    }
    const res = await call<{ result: Meta; files: { path: string; data: Uint8Array }[] }>(
      'process',
      { jobId: id, meta: { ...meta, source_file: 'source.f32' }, files },
      files.map((f) => f.data.buffer),
    )
    await update(id, { step: 'Saving your kit…', progress: 99.5 }, false)
    await store.remove(`jobs/${id}/kit`)
    for (const f of res.files) await store.writeFile(`jobs/${id}/${f.path}`, f.data)
    const r = res.result
    await update(id, {
      status: 'done',
      progress: 100,
      step: 'Done',
      info: r.info,
      separation: r.separation,
      samples: r.samples,
      mix: r.mix,
      pipeline_version: r.pipeline_version ?? 1,
      vocal_options: r.vocal_options,
      elapsed: Math.round((Date.now() - started) / 100) / 10,
    })
  } catch (e: any) {
    console.error('job failed', e)
    await update(id, { status: 'error', step: 'Something went wrong', error: String(e?.message ?? e) || 'Error' })
  } finally {
    running = null
  }
}

// ---------- helpers (main.py) ----------

function summary(m: Meta) {
  const keys = ['id', 'title', 'song_name', 'original_filename', 'created_at', 'status', 'progress', 'step', 'error']
  const out: Meta = Object.fromEntries(keys.map((k) => [k, m[k] ?? null]))
  const info = m.info ?? {}
  out.bpm = info.bpm ?? null
  out.key = info.key ?? null
  out.duration = info.duration ?? null
  out.sample_count = (m.samples ?? []).length
  out.pipeline_version = m.pipeline_version ?? 1
  return out
}

async function sampleOr404(meta: Meta, sid: string): Promise<[Meta, File]> {
  const s = (meta.samples ?? []).find((x: Meta) => x.id === sid)
  if (s) {
    const f = await store.readFile(`jobs/${meta.id}/kit/${s.path}`)
    if (f) return [s, f]
  }
  throw new HttpError(404, 'Sample not found.')
}

function exportSettings(q: URLSearchParams): [number, number] {
  const sr = Number(q.get('sr') ?? SR)
  const bits = Number(q.get('bits') ?? 24)
  if (sr !== 44100 && sr !== 48000) throw new HttpError(400, 'Sample rate must be 44100 or 48000.')
  if (bits !== 16 && bits !== 24) throw new HttpError(400, 'Bit depth must be 16 or 24.')
  return [sr, bits]
}

async function exportBytes(meta: Meta, sample: Meta, file: File, sr: number, bits: number): Promise<Blob> {
  if (sr === SR && bits === 24) return file
  const data = new Uint8Array(await file.arrayBuffer())
  const out = await call<ArrayBuffer>('export', { data, sample, info: meta.info ?? {}, sr, bits }, [data.buffer])
  return new Blob([out], { type: 'audio/wav' })
}

function audioResponse(file: Blob, range?: string | null, extra: Record<string, string> = {}): ApiResponse {
  const size = file.size
  const m = range && /bytes=(\d*)-(\d*)/.exec(range)
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (start >= size) return { status: 416, headers: { 'Content-Range': `bytes */${size}` } }
    if (end < start) end = size - 1
    start = Math.max(0, start)
    return {
      status: 206,
      headers: {
        'Content-Type': 'audio/wav',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1),
        ...extra,
      },
      body: file.slice(start, end + 1, 'audio/wav'),
    }
  }
  return { status: 200, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': String(size), ...extra }, body: file }
}

const attachment = (name: string) => ({ 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` })

async function zipBlob(entries: { name: string; data: () => Promise<Blob | Uint8Array> }[]): Promise<Blob> {
  const parts: BlobPart[] = []
  let fail: Error | null = null
  const zip = new Zip((err, chunk) => {
    if (err) fail = err
    else parts.push(chunk.slice())
  })
  for (const e of entries) {
    const entry = new ZipPassThrough(e.name)
    zip.add(entry)
    const d = await e.data()
    entry.push(d instanceof Uint8Array ? d : new Uint8Array(await d.arrayBuffer()), true)
  }
  zip.end()
  if (fail) throw fail
  return new Blob(parts, { type: 'application/zip' })
}

// ---------- health ----------

let healthCache: Meta | null = null

async function health(): Promise<Meta> {
  if (healthCache) return healthCache
  let gpu = false
  let gpu_name: string | null = null
  let gpu_note = ''
  try {
    const adapter = await (navigator as any).gpu?.requestAdapter({ powerPreference: 'high-performance' })
    const info = adapter?.info ?? {}
    const text = `${info.vendor ?? ''} ${info.architecture ?? ''} ${info.description ?? ''}`.toLowerCase()
    const software = adapter?.isFallbackAdapter || info.isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|softpipe|warp|microsoft basic render/.test(text)
    if (adapter && !software) {
      gpu = true
      const info = adapter.info ?? {}
      gpu_name = info.description || [info.vendor, info.architecture].filter(Boolean).join(' ') || null
    }
  } catch {
    /* no WebGPU */
  }
  if (!gpu)
    gpu_note =
      "This browser can't use your graphics card (WebGPU), so stems are split on the CPU, which is several times slower. Use a recent Chrome or Edge for the fast way."
  healthCache = {
    ok: true,
    engine: 'browser',
    demucs: true,
    demucs_note: '',
    device: gpu ? 'webgpu' : 'wasm',
    gpu,
    gpu_name,
    gpu_note,
    pipeline_version: PIPELINE_VERSION,
  }
  return healthCache
}

// ---------- routes ----------

function json(body: unknown, status = 200): ApiResponse {
  return { status, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

async function route(req: ApiRequest): Promise<ApiResponse> {
  const { method } = req
  const parts = req.path.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  const q = new URLSearchParams(req.search)

  if (parts[0] === 'health') return json(await health())
  if (parts[0] !== 'jobs') throw new HttpError(404, 'Not found')

  if (parts.length === 1) {
    if (method === 'GET') return json((await listJobs()).map(summary))
    if (method === 'POST') {
      if (!req.file) throw new HttpError(400, 'No file was sent.')
      return json(await createJob(req.file))
    }
  }

  const id = parts[1]
  const meta = await load(id)
  const sub = parts[2]

  if (parts.length === 2) {
    if (method === 'GET') return json(meta)
    if (method === 'DELETE') {
      if (meta.status === 'running') throw new HttpError(409, 'This song is still being processed.')
      cache.delete(id)
      await store.remove(jobDir(id))
      return json({ ok: true })
    }
  }

  if (sub === 'reanalyze' && method === 'POST') {
    if (meta.status === 'queued' || meta.status === 'running') return json(meta)
    const extra: Meta = {}
    const vo = req.json?.vocal_options
    if (vo) extra.vocal_options = { tune: !!vo.tune, reverse: !!vo.reverse, shift12: !!vo.shift12 }
    const m = await update(id, { status: 'queued', progress: 0, step: 'Waiting in line…', error: null, ...extra })
    kick()
    return json(m)
  }

  if (sub === 'mix' && method === 'GET') {
    const f = await store.readFile(`${jobDir(id)}/mix.wav`)
    if (!f) throw new HttpError(404, "The full mix isn't ready yet.")
    return audioResponse(f, req.range)
  }

  if (sub === 'samples' && parts.length >= 4) {
    const sid = parts[3]
    const action = parts[4]
    if (action === 'audio' && method === 'GET') {
      const [, f] = await sampleOr404(meta, sid)
      return audioResponse(f, req.range)
    }
    if (action === 'download' && method === 'GET') {
      const [sr, bits] = exportSettings(q)
      const [s, f] = await sampleOr404(meta, sid)
      return audioResponse(await exportBytes(meta, s, f, sr, bits), null, attachment(s.name))
    }
    if (!action && method === 'DELETE') {
      const [s] = await sampleOr404(meta, sid)
      if (!s.user) throw new HttpError(400, 'Only sounds you made in the editor can be deleted.')
      await store.remove(`${jobDir(id)}/kit/${s.path}`)
      await update(id, { samples: meta.samples.filter((x: Meta) => x.id !== sid) })
      return json({ ok: true })
    }
  }

  if (sub === 'kit.zip' && method === 'GET') {
    const [sr, bits] = exportSettings(q)
    if (meta.status !== 'done') throw new HttpError(409, "This kit isn't finished yet.")
    const wanted = q.get('ids') ? new Set(q.get('ids')!.split(',')) : null
    const cats = q.get('cats') ? new Set(q.get('cats')!.split(',')) : null
    const samples = (meta.samples as Meta[]).filter((s) => (!wanted || wanted.has(s.id)) && (!cats || cats.has(s.category)))
    if (!samples.length) throw new HttpError(400, 'Nothing to download.')
    const root = `${meta.song_name}_Kit`
    const info = meta.info ?? {}
    const readme =
      `${meta.title} - sample kit made with Crate Scraper\n` +
      `BPM: ${info.bpm}\nKey: ${info.key}\nTime signature: ${info.time_signature}\n` +
      `Format: WAV ${sr} Hz / ${bits}-bit\n\nMade from a CD you own, for use in your own beats.\n`
    const blob = await zipBlob([
      ...samples.map((s) => ({
        name: `${root}/${s.path}`,
        data: async () => {
          const [, f] = await sampleOr404(meta, s.id)
          return exportBytes(meta, s, f, sr, bits)
        },
      })),
      { name: `${root}/README.txt`, data: async () => new TextEncoder().encode(readme) },
    ])
    return {
      status: 200,
      headers: { 'Content-Type': 'application/zip', ...attachment(`${root}${wanted ? '_Favorites' : ''}.zip`) },
      body: blob,
    }
  }

  if (sub === 'edit' && method === 'POST') {
    if (meta.status !== 'done') throw new HttpError(409, "This kit isn't finished yet.")
    const reqBody = req.json ?? {}
    let source: Uint8Array | null
    if (reqBody.source === 'mix') {
      source = await fileBytes(`${jobDir(id)}/mix.wav`)
      if (!source) throw new HttpError(404, "The full song isn't available for this kit.")
    } else {
      const [, f] = await sampleOr404(meta, reqBody.source)
      source = new Uint8Array(await f.arrayBuffer())
    }
    try {
      if (parts[3] === 'preview') {
        const out = await call<ArrayBuffer>('preview', { meta, req: reqBody, source }, [source.buffer])
        return { status: 200, headers: { 'Content-Type': 'audio/wav' }, body: new Blob([out], { type: 'audio/wav' }) }
      }
      if (parts[3] === 'save') {
        const res = await call<{ record: Meta; files: { path: string; data: Uint8Array }[] }>(
          'save',
          { meta, req: reqBody, source },
          [source.buffer],
        )
        for (const f of res.files) await store.writeFile(`${jobDir(id)}/kit/${f.path}`, f.data)
        const latest = await load(id)
        await update(id, { samples: [...latest.samples.filter((s: Meta) => s.id !== res.record.id), res.record] })
        return json(res.record)
      }
    } catch (e: any) {
      throw new HttpError(400, String(e?.message ?? e))
    }
  }

  throw new HttpError(404, 'Not found')
}

export async function handle(req: ApiRequest): Promise<ApiResponse> {
  try {
    return await route(req)
  } catch (e: any) {
    const status = e instanceof HttpError ? e.status : 500
    if (status === 500) console.error(e)
    return json({ detail: String(e?.message ?? e) }, status)
  }
}

/** Pick up songs that were waiting or half-done when the page was last closed. */
export async function startBackend() {
  for (const m of await listJobs()) {
    if (m.status === 'running') {
      // Only reset it if no other tab is working on it right now.
      const busy = navigator.locks ? (await navigator.locks.query()).held?.some((l) => l.name === 'crate-scraper-engine') : false
      if (!busy) await update(m.id, { status: 'queued', progress: 0, step: 'Waiting in line…' })
    }
  }
  kick()
  warmUp()
}
