/// <reference lib="webworker" />
/*
 * The browser engine: Python (Pyodide) running the same analysis code as the desktop server,
 * plus ONNX Runtime running the Demucs stem splitter on the GPU (WebGPU) or CPU (WebAssembly).
 *
 * Messages in:  { id, type: 'init' | 'process' | 'preview' | 'save' | 'export' | 'decode', ... }
 * Messages out: { id, ok, result | error }, plus { type: 'progress', jobId, pct, step } while a job runs.
 */
import * as ort from 'onnxruntime-web/webgpu'
import { MODEL_CACHE, MODEL_URL, ORT_URL, PY_BUNDLE_URL, PYODIDE_URL } from './config'

declare const self: DedicatedWorkerGlobalScope

type Py = {
  loadPackage: (names: string[], opts?: object) => Promise<void>
  unpackArchive: (buf: Uint8Array, format: string, opts?: object) => void
  runPython: (code: string) => unknown
  globals: { get: (name: string) => any }
  FS: any
  toPy: (x: unknown) => any
}

let pyPromise: Promise<Py> | null = null
let crate: any = null
let session: ort.InferenceSession | null = null
let sessionPromise: Promise<void> | null = null
let device: 'webgpu' | 'wasm' = 'wasm'
let currentJob: string | null = null

function progress(pct: number, step: string) {
  self.postMessage({ type: 'progress', jobId: currentJob, pct, step })
}

async function loadPython(): Promise<Py> {
  const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE_URL}pyodide.mjs`)
  const py: Py = await loadPyodide({ indexURL: PYODIDE_URL, stdout: () => {}, stderr: (s: string) => console.warn('[py]', s) })
  await py.loadPackage(
    ['numpy', 'scipy', 'soundfile', 'soxr', 'cffi', 'msgpack', 'joblib', 'lazy_loader', 'decorator', 'typing_extensions', 'platformdirs'],
    { messageCallback: () => {} },
  )
  const bundle = new Uint8Array(await (await fetch(PY_BUNDLE_URL, { cache: 'no-cache' })).arrayBuffer())
  py.unpackArchive(bundle, 'zip', { extractDir: '/home/pyodide/crate' })
  ;(self as any).crateEngine = {
    progress,
    get device() {
      return device
    },
    ready_model: () => loadModel(),
    infer,
  }
  py.runPython("import sys; sys.path.insert(0, '/home/pyodide/crate'); import crate_browser")
  crate = py.globals.get('crate_browser')
  return py
}

function python() {
  pyPromise ??= loadPython().catch((e) => {
    pyPromise = null
    throw e
  })
  return pyPromise
}

// ---------- the stem splitting model ----------

async function fetchModel(): Promise<Uint8Array> {
  const manifestUrl = new URL('manifest.json', new URL(MODEL_URL, self.location.href)).href
  const manifest = (await (await fetch(manifestUrl)).json()) as { parts: string[]; bytes: number }
  const cache = 'caches' in self ? await caches.open(MODEL_CACHE) : null
  const out = new Uint8Array(manifest.bytes)
  let done = 0
  for (const part of manifest.parts) {
    const url = new URL(part, manifestUrl).href
    let res = cache ? await cache.match(url) : undefined
    const fromCache = !!res
    if (!res) {
      res = await fetch(url)
      if (!res.ok) throw new Error(`Couldn't download the stem separation model (${res.status}).`)
    }
    const reader = res.clone().body!.getReader()
    for (;;) {
      const { done: end, value } = await reader.read()
      if (end) break
      out.set(value, done)
      done += value.length
      if (!fromCache) progress(3, `Downloading the stem separation model, first time only (${Math.round((100 * done) / manifest.bytes)}%)…`)
    }
    if (cache && !fromCache) await cache.put(url, res).catch(() => {})
  }
  if (done !== manifest.bytes) throw new Error('The stem separation model download was incomplete. Try again.')
  return out
}

let modelBytes: Uint8Array | null = null

/** A "GPU" that is really the CPU pretending (SwiftShader etc.): far slower than the plain CPU path. */
export function isSoftwareAdapter(adapter: any): boolean {
  const info = adapter?.info ?? {}
  const text = `${info.vendor ?? ''} ${info.architecture ?? ''} ${info.description ?? ''} ${info.device ?? ''}`.toLowerCase()
  return !!(adapter?.isFallbackAdapter || info.isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|softpipe|warp|microsoft basic render/.test(text))
}
let gpuChecked = false
const GPU_OK_KEY = '/__crate-webgpu-verified-v1'

async function createSession(model: Uint8Array) {
  ort.env.wasm.wasmPaths = new URL(ORT_URL, self.location.href).href
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1
  if ((navigator as any).gpu) {
    try {
      const adapter = await (navigator as any).gpu.requestAdapter({ powerPreference: 'high-performance' })
      if (adapter && !isSoftwareAdapter(adapter)) {
        session = await ort.InferenceSession.create(model, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' })
        device = 'webgpu'
        modelBytes = model
        const cache = 'caches' in self ? await caches.open(MODEL_CACHE) : null
        gpuChecked = !!(cache && (await cache.match(GPU_OK_KEY)))
        return
      }
    } catch (e) {
      console.warn('WebGPU unavailable, using the CPU', e)
    }
  }
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  device = 'wasm'
}

function loadModel() {
  sessionPromise ??= (async () => {
    const model = await fetchModel()
    progress(3, 'Starting the stem separation model…')
    await createSession(model)
  })().catch((e) => {
    sessionPromise = null
    throw e
  })
  return sessionPromise
}

function feeds(mix: Float32Array, mag: Float32Array) {
  return {
    mix: new ort.Tensor('float32', mix, [1, 2, mix.length / 2]),
    mag: new ort.Tensor('float32', mag, [1, 4, 2048, mag.length / (4 * 2048)]),
  }
}

/**
 * The first time a graphics card is used, its result for one chunk is checked against the CPU.
 * If they disagree (a driver problem), the CPU is used from then on, so stems are never garbage.
 */
async function verifyGpu(mix: Float32Array, mag: Float32Array, gpu: { spec: Float32Array; wave: Float32Array }) {
  gpuChecked = true
  progress(3, 'Checking your graphics card gives the right results (first time only)…')
  let cpu: ort.InferenceSession | null = await ort.InferenceSession.create(modelBytes!, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  const out = await cpu.run(feeds(mix, mag))
  const close = (a: Float32Array, b: Float32Array) => {
    let diff = 0
    let peak = 1e-6
    for (let i = 0; i < a.length; i++) {
      if (!Number.isFinite(a[i])) return false
      diff = Math.max(diff, Math.abs(a[i] - b[i]))
      peak = Math.max(peak, Math.abs(b[i]))
    }
    return diff <= 0.02 * peak
  }
  const ok = close(gpu.spec, out.spec.data as Float32Array) && close(gpu.wave, out.wave.data as Float32Array)
  if (ok) {
    await cpu.release()
    cpu = null
    const cache = 'caches' in self ? await caches.open(MODEL_CACHE) : null
    await cache?.put(GPU_OK_KEY, new Response('ok')).catch(() => {})
    return null
  }
  console.warn('WebGPU results differ from the CPU: using the CPU')
  await session?.release()
  session = cpu
  device = 'wasm'
  return { spec: out.spec.data as Float32Array, wave: out.wave.data as Float32Array }
}

async function infer(mix: Float32Array, mag: Float32Array) {
  let out: { spec: Float32Array; wave: Float32Array }
  try {
    const r = await session!.run(feeds(mix, mag))
    out = { spec: r.spec.data as Float32Array, wave: r.wave.data as Float32Array }
  } catch (e) {
    if (device !== 'webgpu') throw e
    // e.g. the card ran out of memory: carry on with the CPU.
    console.warn('WebGPU run failed, switching to the CPU', e)
    await session?.release().catch(() => {})
    session = await ort.InferenceSession.create(modelBytes!, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
    device = 'wasm'
    gpuChecked = true
    const r = await session.run(feeds(mix, mag))
    return { spec: r.spec.data as Float32Array, wave: r.wave.data as Float32Array }
  }
  if (device === 'webgpu' && !gpuChecked) return (await verifyGpu(mix, mag, out)) ?? out
  return out
}

// ---------- jobs ----------

type FileIn = { path: string; data: Uint8Array }

function writeFiles(py: Py, dir: string, files: FileIn[]) {
  for (const f of files) {
    const p = `${dir}/${f.path}`
    py.FS.mkdirTree(p.slice(0, p.lastIndexOf('/')))
    py.FS.writeFile(p, f.data)
  }
}

function collect(py: Py, dir: string, base = dir, out: FileIn[] = []): FileIn[] {
  for (const name of py.FS.readdir(dir)) {
    if (name === '.' || name === '..') continue
    const p = `${dir}/${name}`
    if (py.FS.isDir(py.FS.stat(p).mode)) collect(py, p, base, out)
    else out.push({ path: p.slice(base.length + 1), data: py.FS.readFile(p) })
  }
  return out
}

function rmrf(py: Py, dir: string) {
  try {
    py.runPython(`import shutil; shutil.rmtree(${JSON.stringify(dir)}, ignore_errors=True)`)
  } catch {
    /* already gone */
  }
}

function bytesOf(x: any): Uint8Array {
  const v = x.toJs ? x.toJs() : x
  x.destroy?.()
  return v instanceof Uint8Array ? v : new Uint8Array(v)
}

const handlers: Record<string, (msg: any) => Promise<{ result: unknown; transfer?: Transferable[] }>> = {
  async init() {
    await python()
    return { result: { ok: true } }
  },

  /** Decode a file the browser couldn't (e.g. AIFF) with libsndfile, at 44.1 kHz. Returns raw float32 L then R. */
  async decode({ data }: { data: Uint8Array }) {
    const py = await python()
    py.FS.writeFile('/tmp/decode-in', data)
    py.runPython(`
import numpy as np, soundfile as sf
from app.audio_io import resample
d, sr = sf.read('/tmp/decode-in', dtype='float32', always_2d=True)
d = d.T
if d.shape[0] == 1: d = np.concatenate([d, d])
d = resample(d[:2], sr, 44100).astype(np.float32)
d.tofile('/tmp/decode-out')
`)
    const out: Uint8Array = py.FS.readFile('/tmp/decode-out')
    py.FS.unlink('/tmp/decode-in')
    py.FS.unlink('/tmp/decode-out')
    return { result: out.buffer, transfer: [out.buffer] }
  },

  /** Run the whole pipeline. `files` are the job's inputs laid out like the job folder. */
  async process({ jobId, meta, files }: { jobId: string; meta: object; files: FileIn[] }) {
    const py = await python()
    const dir = `/tmp/crate/jobs/${jobId}`
    rmrf(py, dir)
    py.FS.mkdirTree(`${dir}/kit`)
    writeFiles(py, dir, files)
    currentJob = jobId
    try {
      const json: string = await crate.process(dir, JSON.stringify(meta))
      const out = collect(py, dir).filter((f) => f.path.startsWith('kit/') || f.path === 'mix.wav')
      return { result: { result: JSON.parse(json), files: out }, transfer: out.map((f) => f.data.buffer) }
    } finally {
      currentJob = null
      rmrf(py, dir)
    }
  },

  async preview({ meta, req, source }: { meta: object; req: object; source: Uint8Array }) {
    const py = await python()
    py.FS.writeFile('/tmp/edit-src.wav', source)
    try {
      const out = bytesOf(crate.edit_preview(JSON.stringify(meta), JSON.stringify(req), '/tmp/edit-src.wav'))
      return { result: out.buffer, transfer: [out.buffer] }
    } finally {
      py.FS.unlink('/tmp/edit-src.wav')
    }
  },

  async save({ meta, req, source }: { meta: object; req: object; source: Uint8Array }) {
    const py = await python()
    py.FS.writeFile('/tmp/edit-src.wav', source)
    rmrf(py, '/tmp/edit-out')
    py.FS.mkdirTree('/tmp/edit-out')
    try {
      const record = JSON.parse(crate.edit_save(JSON.stringify(meta), JSON.stringify(req), '/tmp/edit-src.wav', '/tmp/edit-out'))
      const files = collect(py, '/tmp/edit-out')
      return { result: { record, files }, transfer: files.map((f) => f.data.buffer) }
    } finally {
      py.FS.unlink('/tmp/edit-src.wav')
      rmrf(py, '/tmp/edit-out')
    }
  },

  async export({ data, sample, info, sr, bits }: { data: Uint8Array; sample: object; info: object; sr: number; bits: number }) {
    const py = await python()
    py.FS.writeFile('/tmp/export-src.wav', data)
    try {
      const out = bytesOf(crate.export_wav('/tmp/export-src.wav', JSON.stringify(sample), JSON.stringify(info ?? {}), sr, bits))
      return { result: out.buffer, transfer: [out.buffer] }
    } finally {
      py.FS.unlink('/tmp/export-src.wav')
    }
  },
}

// One request at a time: Python is single-threaded, and a song uses all the memory it can get.
let chain: Promise<unknown> = Promise.resolve()
self.onmessage = (e: MessageEvent) => {
  const msg = e.data
  if (!msg || typeof msg.type !== 'string' || !(msg.type in handlers)) return
  chain = chain.then(async () => {
    try {
      const { result, transfer } = await handlers[msg.type](msg)
      self.postMessage({ id: msg.id, ok: true, result }, transfer ?? [])
    } catch (err: any) {
      const text = String(err?.message ?? err)
      // Python errors carry a traceback: show the user only the last line.
      const last = text.trim().split('\n').filter(Boolean).pop() ?? text
      console.error(text)
      self.postMessage({ id: msg.id, ok: false, error: last.replace(/^[\w.]*(Error|Exception): /, '') })
    }
  })
}
