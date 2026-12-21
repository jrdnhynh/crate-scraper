export type Sample = {
  id: string
  name: string
  path: string
  folder: string
  duration: number
  peaks: number[]
  kind: string
  category: string
  label?: string
  stem?: string
  bpm?: number
  key?: string
  silent?: boolean
  note?: string
  clean?: number
  source_time?: number
  source?: 'full' | 'drums' | 'bass' | 'melody' | 'vocals'
  bars?: number
  loopable?: number
  rank?: number
  variant?: 'rev' | 'up12' | 'down12' | null
  tuned?: boolean
  /** Made by you in the editor (can be deleted). */
  user?: boolean
  source_id?: string
  chord?: boolean
  chords?: string[]
  fx?: 'intro' | 'outro' | 'build' | 'revcymbal' | 'swell' | 'fall' | 'ambience' | 'padfreeze'
}

export type VocalOptions = { tune: boolean; reverse: boolean; shift12: boolean }

export type SongInfo = {
  bpm: number
  beats: number[]
  downbeats: number[]
  beats_per_bar: number
  time_signature: string
  key: string
  key_short: string
  key_confidence: number
  key_relative?: string
  duration: number
}

export type JobStatus = 'queued' | 'running' | 'done' | 'error'

export type Job = {
  id: string
  title: string
  song_name: string
  original_filename: string
  created_at: number
  status: JobStatus
  progress: number
  step: string
  error: string | null
  info: SongInfo | null
  separation: { method: 'demucs' | 'rough'; device: string; note: string } | null
  samples: Sample[]
  mix?: { path: string; duration: number; peaks: number[] } | null
  elapsed?: number
  pipeline_version?: number
  vocal_options?: Partial<VocalOptions> | null
}

export type JobSummary = Pick<
  Job,
  'id' | 'title' | 'song_name' | 'original_filename' | 'created_at' | 'status' | 'progress' | 'step' | 'error'
> & {
  bpm: number | null
  key: string | null
  duration: number | null
  sample_count: number
  pipeline_version?: number
}

export type Health = {
  ok: boolean
  /** "browser" when everything runs in this tab (website / desktop app) */
  engine?: 'browser'
  device?: string
  demucs: boolean
  demucs_note: string
  gpu: boolean
  gpu_name?: string | null
  /** set when an NVIDIA card is present but PyTorch can't use it */
  gpu_note?: string
  pipeline_version: number
}

export type EditRequest = {
  source: string // a sample id, or "mix" for the full song
  start: number
  end: number | null
  reverse: boolean
  normalize: boolean
  fade_in_ms: number
  fade_out_ms: number
  semitones: number
  target_bpm: number | null
}

export type ExportSettings = { sr: 44100 | 48000; bits: 16 | 24 }

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body?.detail) msg = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* not json */
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export const api = {
  health: () => fetch('/api/health').then((r) => json<Health>(r)),
  jobs: () => fetch('/api/jobs').then((r) => json<JobSummary[]>(r)),
  job: (id: string) => fetch(`/api/jobs/${id}`).then((r) => json<Job>(r)),
  reanalyze: (id: string, vocalOptions?: VocalOptions) =>
    fetch(`/api/jobs/${id}/reanalyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(vocalOptions ? { vocal_options: vocalOptions } : {}),
    }).then((r) => json<Job>(r)),
  deleteJob: (id: string) => fetch(`/api/jobs/${id}`, { method: 'DELETE' }).then((r) => json<{ ok: boolean }>(r)),

  /** Upload with progress (fetch can't report upload progress, XHR can). */
  upload(file: File, onProgress: (frac: number) => void): Promise<Job> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/jobs')
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      xhr.onload = () => {
        try {
          const body = JSON.parse(xhr.responseText)
          if (xhr.status >= 200 && xhr.status < 300) resolve(body as Job)
          else reject(new Error(body?.detail ?? `Upload failed (${xhr.status})`))
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`))
        }
      }
      xhr.onerror = () => reject(new Error("Couldn't reach the Crate Scraper engine. Refresh the page and try again."))
      const form = new FormData()
      form.append('file', file)
      xhr.send(form)
    })
  },

  editPreview: async (jobId: string, req: EditRequest): Promise<ArrayBuffer> => {
    const r = await fetch(`/api/jobs/${jobId}/edit/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    })
    if (!r.ok) await json(r)
    return r.arrayBuffer()
  },
  editSave: (jobId: string, req: EditRequest) =>
    fetch(`/api/jobs/${jobId}/edit/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }).then((r) => json<Sample>(r)),
  deleteSample: (jobId: string, sampleId: string) =>
    fetch(`/api/jobs/${jobId}/samples/${encodeURIComponent(sampleId)}`, { method: 'DELETE' }).then((r) => json<{ ok: boolean }>(r)),

  sampleUrl: (jobId: string, sampleId: string) => `/api/jobs/${jobId}/samples/${encodeURIComponent(sampleId)}/audio`,
  mixUrl: (jobId: string) => `/api/jobs/${jobId}/mix`,
  sampleDownloadUrl: (jobId: string, sampleId: string, s: ExportSettings) =>
    `/api/jobs/${jobId}/samples/${encodeURIComponent(sampleId)}/download?sr=${s.sr}&bits=${s.bits}`,
  kitUrl: (jobId: string, s: ExportSettings, ids?: string[], cats?: string[]) =>
    `/api/jobs/${jobId}/kit.zip?sr=${s.sr}&bits=${s.bits}` +
    (ids?.length ? `&ids=${ids.map(encodeURIComponent).join(',')}` : '') +
    (cats?.length ? `&cats=${cats.join(',')}` : ''),
}

/** Must match PIPELINE_VERSION in backend/app/pipeline.py. Kits made with a lower version can be updated. */
export const APP_PIPELINE_VERSION = 5

export const ACCEPTED = ['.wav', '.flac', '.mp3', '.aiff', '.aif', '.m4a']

export function fmtTime(sec: number | null | undefined): string {
  if (sec == null || !isFinite(sec)) return '--:--'
  if (sec < 10) return `${sec.toFixed(2)}s`
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function fmtDate(ts: number): string {
  const d = new Date(ts * 1000)
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
