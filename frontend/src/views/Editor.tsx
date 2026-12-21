import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { api, type EditRequest, type Job, type Sample } from '../api'
import { audioContext, decodeBytes, playBuffer } from '../audio'
import { HeadLink, Panel, PanelHead, Term } from '../components/ui'
import { stopAllPlayback } from '../components/Waveform'

/* ---------- context: lets any sound row open the editor or delete your own sounds ---------- */
/** Settings an idea can open the editor with. */
export type EditPreset = { reverse?: boolean; semitones?: number; targetBpm?: number; fadeIn?: number; fadeOut?: number; normalize?: boolean; bars?: number }
type EditApi = { edit: (source: string, preset?: EditPreset) => void; remove: (s: Sample) => void }
export const EditContext = createContext<EditApi | null>(null)
export const useEdit = () => useContext(EditContext)

/** "✎ Edit" (and "✕ Delete" for sounds you made) links for a sound row. */
export function EditLinks({ s }: { s: Sample }) {
  const ed = useEdit()
  if (!ed) return null
  return (
    <>
      <HeadLink onClick={() => ed.edit(s.id)} title="Trim, reverse, pitch, stretch… saves a new copy">
        ✎ Edit
      </HeadLink>
      {s.user && (
        <HeadLink onClick={() => ed.remove(s)} title="Delete this sound you made">
          ✕
        </HeadLink>
      )}
    </>
  )
}

/* ---------- waveform data ---------- */
type Peaks = { min: Float32Array; max: Float32Array; perSec: number; duration: number }

async function loadPeaks(url: string, signal: AbortSignal): Promise<Peaks> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error(`Couldn't load the sound (${r.status})`)
  const buf = await decodeBytes(await r.arrayBuffer())
  const duration = buf.duration
  // Enough detail to zoom right in on a short sound, but capped so a whole song stays small.
  const perSec = Math.max(100, Math.min(4000, 240000 / Math.max(duration, 0.01)))
  const n = Math.max(1, Math.ceil(duration * perSec))
  const min = new Float32Array(n)
  const max = new Float32Array(n)
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c))
  const step = buf.sampleRate / perSec
  for (let i = 0; i < n; i++) {
    let lo = 0
    let hi = 0
    const s0 = Math.floor(i * step)
    const s1 = Math.min(buf.length, Math.floor((i + 1) * step))
    for (const ch of chans)
      for (let j = s0; j < s1; j++) {
        const v = ch[j]
        if (v < lo) lo = v
        else if (v > hi) hi = v
      }
    min[i] = lo
    max[i] = hi
  }
  return { min, max, perSec, duration }
}

function draw(
  cv: HTMLCanvasElement,
  pk: Peaks | null,
  v0: number,
  v1: number,
  sel: [number, number],
  grid: { t: number; bar: boolean }[],
  playhead: number | null,
  handles: boolean,
) {
  const dpr = window.devicePixelRatio || 1
  const w = cv.clientWidth
  const h = cv.clientHeight
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr)
    cv.height = Math.round(h * dpr)
  }
  const g = cv.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, w, h)
  const span = Math.max(1e-6, v1 - v0)
  const X = (t: number) => ((t - v0) / span) * w
  const sx0 = X(sel[0])
  const sx1 = X(sel[1])

  // selection shading
  g.fillStyle = 'rgba(122,133,144,0.16)'
  g.fillRect(sx0, 0, sx1 - sx0, h)

  // beat grid
  for (const b of grid) {
    if (b.t < v0 || b.t > v1) continue
    const x = Math.round(X(b.t)) + 0.5
    g.strokeStyle = b.bar ? '#b9bfc5' : '#e4e6e8'
    g.beginPath()
    g.moveTo(x, 0)
    g.lineTo(x, h)
    g.stroke()
  }

  // waveform
  if (pk) {
    const mid = h / 2
    const amp = h / 2 - 3
    for (let x = 0; x < w; x++) {
      const t0 = v0 + (x / w) * span
      const t1 = v0 + ((x + 1) / w) * span
      const i0 = Math.max(0, Math.floor(t0 * pk.perSec))
      const i1 = Math.min(pk.min.length, Math.max(i0 + 1, Math.ceil(t1 * pk.perSec)))
      let lo = 0
      let hi = 0
      for (let i = i0; i < i1; i++) {
        if (pk.min[i] < lo) lo = pk.min[i]
        if (pk.max[i] > hi) hi = pk.max[i]
      }
      const inside = x >= sx0 && x <= sx1
      g.fillStyle = inside ? '#5d656d' : '#b3b8bd'
      const y0 = mid - hi * amp
      const y1 = mid - lo * amp
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0))
    }
  } else {
    g.fillStyle = '#8a8f94'
    g.font = '11px Verdana, sans-serif'
    g.fillText('Loading waveform…', 8, h / 2 + 4)
  }

  // handles
  g.fillStyle = '#7a8590'
  for (const x of [sx0, sx1]) {
    if (x < -2 || x > w + 2) continue
    g.fillRect(Math.round(x) - 1, 0, 2, h)
    if (handles) {
      g.fillRect(Math.round(x) - 4, 0, 8, 10)
      g.fillRect(Math.round(x) - 4, h - 10, 8, 10)
    }
  }

  if (playhead != null && playhead >= v0 && playhead <= v1) {
    g.fillStyle = '#4b5e1e'
    g.fillRect(Math.round(X(playhead)), 0, 1, h)
  }
}

/* ---------- helpers ---------- */
const FADES: [number, string][] = [
  [0, 'Off'],
  [10, '10ms'],
  [50, '50ms'],
  [250, '¼s'],
  [1000, '1s'],
]
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

function transposeKey(key: string | undefined, semis: number): string | undefined {
  if (!key || !semis) return key
  const m = key.match(/^([A-G]#?)(.*)$/)
  if (!m || !NOTES.includes(m[1])) return key
  return NOTES[(NOTES.indexOf(m[1]) + semis + 120) % 12] + m[2]
}

function fmtSec(t: number) {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s.toFixed(2).padStart(5, '0')}`
}

const PICK_SOURCES = [
  ['mix', 'Full song'],
  ['drums', 'Drums'],
  ['bass', 'Bass'],
  ['melody', 'Melody'],
  ['vocals', 'Vocals'],
] as const

/* ---------- the editor ---------- */
type Props = {
  job: Job
  source: string
  preset?: EditPreset
  /** changes each time the editor is (re)opened, so a new preset applies even for the same sound */
  nonce?: number
  setSource: (s: string) => void
  onClose: () => void
  onSaved: (s: Sample) => void
}

export function EditorPanel({ job, source, preset, nonce, setSource, onClose, onSaved }: Props) {
  const info = job.info!
  const sample = source === 'mix' ? null : (job.samples.find((s) => s.id === source) ?? null)
  const isPick = source === 'mix' || sample?.kind === 'stem'
  const url = sample ? api.sampleUrl(job.id, sample.id) : api.mixUrl(job.id)
  const duration = sample ? sample.duration : (job.mix?.duration ?? info.duration)
  const long = duration > 20
  const stems = job.samples.filter((s) => s.kind === 'stem')
  const stemFor = (k: string) => stems.find((s) => (s.stem ?? '').toLowerCase().startsWith(k === 'melody' ? 'other' : k) || s.label?.toLowerCase().startsWith(k))

  // Original tempo (for stretching) and the beat grid inside this sound.
  const srcBpm: number | null =
    !sample || ['stem', 'loop', 'pick', 'phrase', 'melodyphrase'].includes(sample.kind) ? (sample?.bpm ?? info.bpm) : (sample.bpm ?? null)
  const bpb = info.beats_per_bar || 4
  const grid = useMemo(() => {
    if (!sample || sample.kind === 'stem') {
      const down = new Set(info.downbeats.map((d) => d.toFixed(3)))
      return info.beats.map((t) => ({ t, bar: down.has(t.toFixed(3)) }))
    }
    if ((sample.kind === 'phrase' || sample.kind === 'melodyphrase') && sample.source_time != null) {
      const down = new Set(info.downbeats.map((d) => d.toFixed(3)))
      return info.beats
        .filter((t) => t >= sample.source_time! - 0.01 && t <= sample.source_time! + sample.duration)
        .map((t) => ({ t: t - sample.source_time!, bar: down.has(t.toFixed(3)) }))
    }
    if (sample.bpm && ['loop', 'pick', 'fx'].includes(sample.kind)) {
      const out: { t: number; bar: boolean }[] = []
      const beat = 60 / sample.bpm
      for (let i = 0; i * beat <= sample.duration + 1e-3; i++) out.push({ t: i * beat, bar: i % bpb === 0 })
      return out
    }
    return []
  }, [sample, info, bpb])
  const hasGrid = grid.length > 1

  // ---- state ----
  const [pk, setPk] = useState<Peaks | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [sel, setSel] = useState<[number, number]>([0, duration])
  const [view, setView] = useState<[number, number]>([0, duration])
  const [snap, setSnap] = useState(true)
  const [reverse, setReverse] = useState(false)
  const [normalize, setNormalize] = useState(false)
  const [fadeIn, setFadeIn] = useState(0)
  const [fadeOut, setFadeOut] = useState(0)
  const [semis, setSemis] = useState(0)
  const [bpmText, setBpmText] = useState('')
  const [playing, setPlaying] = useState<'once' | 'loop' | null>(null)
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [playhead, setPlayhead] = useState<number | null>(null)

  const nearestIdx = useCallback(
    (t: number) => {
      let best = 0
      for (let i = 1; i < grid.length; i++) if (Math.abs(grid[i].t - t) < Math.abs(grid[best].t - t)) best = i
      return best
    },
    [grid],
  )
  const snapT = useCallback((t: number) => (snap && hasGrid ? grid[nearestIdx(t)].t : t), [snap, hasGrid, grid, nearestIdx])

  const fit = useCallback(
    (a: number, b: number) => {
      const pad = Math.max(0.15, (b - a) * 0.25)
      setView([Math.max(0, a - pad), Math.min(duration, b + pad)])
    },
    [duration],
  )

  // New source: reset everything and choose a sensible starting selection.
  useEffect(() => {
    setReverse(!!preset?.reverse)
    setNormalize(!!preset?.normalize)
    setFadeIn(preset?.fadeIn ?? 0)
    setFadeOut(preset?.fadeOut ?? 0)
    setSemis(preset?.semitones ?? 0)
    setBpmText(preset?.targetBpm ? String(Math.round(preset.targetBpm)) : '')
    setMsg(preset ? { ok: true, text: 'Idea loaded. Press ↻ Loop preview to hear it, then tweak and save.' } : null)
    if (long && hasGrid) {
      // 4 bars, starting on the first bar line a quarter of the way in
      const startAt = grid.findIndex((g) => g.bar && g.t >= duration * 0.25)
      const i = startAt >= 0 ? startAt : 0
      const a = grid[i].t
      const b = grid[Math.min(grid.length - 1, i + (preset?.bars ?? 4) * bpb)]?.t ?? Math.min(duration, a + 8)
      setSel([a, b])
      fit(a, b)
    } else {
      setSel([0, duration])
      setView([0, duration])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, nonce])

  useEffect(() => {
    const ac = new AbortController()
    setPk(null)
    setLoadErr(null)
    loadPeaks(url, ac.signal)
      .then(setPk)
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setLoadErr(e.message)
      })
    return () => ac.abort()
  }, [url])

  // ---- the request that describes the current edit ----
  const targetBpm = (() => {
    const v = parseFloat(bpmText)
    return srcBpm && isFinite(v) && v >= 30 && v <= 300 && Math.abs(v - srcBpm) > 0.05 ? v : null
  })()
  const req: EditRequest = {
    source,
    start: +sel[0].toFixed(4),
    end: +sel[1].toFixed(4),
    reverse,
    normalize,
    fade_in_ms: fadeIn,
    fade_out_ms: fadeOut,
    semitones: semis,
    target_bpm: targetBpm,
  }
  const reqKey = JSON.stringify(req)

  // ---- preview ----
  const cache = useRef(new Map<string, AudioBuffer>())
  const stopRef = useRef<(() => void) | null>(null)
  const anim = useRef<number | null>(null)
  const playToken = useRef(0)

  const stop = useCallback(() => {
    playToken.current++
    stopRef.current?.()
    stopRef.current = null
  }, [])

  const preview = useCallback(
    async (mode: 'once' | 'loop') => {
      const token = ++playToken.current
      const key = reqKey
      let buf = cache.current.get(key)
      if (!buf) {
        setBusy('preview')
        setMsg(null)
        try {
          buf = await decodeBytes(await api.editPreview(job.id, JSON.parse(key) as EditRequest))
          if (cache.current.size > 12) cache.current.clear()
          cache.current.set(key, buf)
        } catch (e) {
          setMsg({ ok: false, text: (e as Error).message })
          return
        } finally {
          setBusy(null)
        }
      }
      if (token !== playToken.current) return // something else was clicked while it rendered
      stopRef.current?.()
      const c = audioContext()
      const t0 = c.currentTime
      const len = buf.duration
      const [a, b] = sel
      const rev = reverse
      setPlaying(mode)
      const stopFn = playBuffer(
        buf,
        () => {
          if (stopRef.current === stopFn) stopRef.current = null
          setPlaying(null)
          setPlayhead(null)
          if (anim.current) cancelAnimationFrame(anim.current)
        },
        mode === 'loop',
      )
      stopRef.current = stopFn
      const tick = () => {
        let f = (c.currentTime - t0) / len
        if (mode === 'loop') f %= 1
        else if (f > 1) return
        setPlayhead(rev ? b - f * (b - a) : a + f * (b - a))
        anim.current = requestAnimationFrame(tick)
      }
      if (anim.current) cancelAnimationFrame(anim.current)
      anim.current = requestAnimationFrame(tick)
    },
    [reqKey, job.id, sel, duration, reverse],
  )

  // While loop preview runs, changes are heard straight away.
  const loopingRef = useRef(false)
  loopingRef.current = playing === 'loop'
  useEffect(() => {
    if (!loopingRef.current) return
    const t = window.setTimeout(() => void preview('loop'), 250)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqKey])

  useEffect(
    () => () => {
      stop()
      if (anim.current) cancelAnimationFrame(anim.current)
    },
    [stop],
  )

  const save = async () => {
    setBusy('save')
    setMsg(null)
    try {
      const rec = await api.editSave(job.id, req)
      onSaved(rec)
      setMsg({ ok: true, text: `Saved as ${rec.path}. It's in the kit and the zip now.` })
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  // ---- drawing ----
  const detailRef = useRef<HTMLCanvasElement>(null)
  const overRef = useRef<HTMLCanvasElement>(null)
  const [, setW] = useState(0)
  useEffect(() => {
    const ro = new ResizeObserver(() => setW((n) => n + 1))
    if (detailRef.current) ro.observe(detailRef.current)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (detailRef.current) draw(detailRef.current, pk, view[0], view[1], sel, grid, playhead, true)
    if (overRef.current) draw(overRef.current, pk, 0, duration, sel, [], playhead, false)
  })

  // ---- mouse / touch ----
  const drag = useRef<{ mode: 'a' | 'b' | 'new'; anchor: number; canvas: 'detail' | 'over' } | null>(null)
  const timeAt = (e: RPointerEvent<HTMLCanvasElement>, v0: number, v1: number) => {
    const r = e.currentTarget.getBoundingClientRect()
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
    return v0 + f * (v1 - v0)
  }
  const onDown = (e: RPointerEvent<HTMLCanvasElement>, which: 'detail' | 'over') => {
    const [v0, v1] = which === 'detail' ? view : [0, duration]
    const t = timeAt(e, v0, v1)
    const pxPerSec = e.currentTarget.getBoundingClientRect().width / (v1 - v0)
    e.currentTarget.setPointerCapture(e.pointerId)
    if (which === 'detail' && Math.abs(t - sel[0]) * pxPerSec < 7) drag.current = { mode: 'a', anchor: sel[1], canvas: which }
    else if (which === 'detail' && Math.abs(t - sel[1]) * pxPerSec < 7) drag.current = { mode: 'b', anchor: sel[0], canvas: which }
    else {
      const st = snapT(t)
      drag.current = { mode: 'new', anchor: st, canvas: which }
      setSel([st, st])
    }
  }
  const onMove = (e: RPointerEvent<HTMLCanvasElement>, which: 'detail' | 'over') => {
    const [v0, v1] = which === 'detail' ? view : [0, duration]
    const cv = e.currentTarget
    const t = snapT(timeAt(e, v0, v1))
    const d = drag.current
    if (!d || d.canvas !== which) {
      // show a resize cursor over the handles
      if (which === 'detail') {
        const pxPerSec = cv.getBoundingClientRect().width / (v1 - v0)
        const raw = timeAt(e, v0, v1)
        cv.style.cursor = Math.min(Math.abs(raw - sel[0]), Math.abs(raw - sel[1])) * pxPerSec < 7 ? 'ew-resize' : 'crosshair'
      }
      return
    }
    const a = Math.min(d.anchor, t)
    const b = Math.max(d.anchor, t)
    setSel([a, b])
  }
  const onUp = (which: 'detail' | 'over') => {
    const d = drag.current
    drag.current = null
    if (!d) return
    let [a, b] = sel
    if (b - a < 0.02) {
      // a click without a drag: keep the old length, starting here
      const len = Math.max(0.05, hasGrid && snap ? 60 / (srcBpm || info.bpm) * bpb : 1)
      b = Math.min(duration, a + len)
      a = Math.min(a, b - 0.02)
      setSel([a, b])
    }
    if (which === 'over') fit(a, b)
  }

  // Quick length buttons: 1 / 2 / 4 / 8 bars from the start handle.
  const setBars = (n: number) => {
    const i = nearestIdx(sel[0])
    const a = grid[i].t
    const j = i + n * bpb
    const b = j < grid.length ? grid[j].t : Math.min(duration, a + (n * bpb * 60) / (srcBpm || info.bpm))
    setSel([a, b])
    if (long) fit(a, b)
  }

  const selLen = sel[1] - sel[0]
  const barsLen = srcBpm ? selLen / ((bpb * 60) / srcBpm) : 0
  const barsLabel = srcBpm && Math.abs(barsLen - Math.round(barsLen)) < 0.03 && Math.round(barsLen) >= 1 ? ` (${Math.round(barsLen)} bar${Math.round(barsLen) > 1 ? 's' : ''})` : ''
  const keyNow = transposeKey(sample ? (sample.note ?? sample.key) : info.key_short, semis)
  const title = isPick ? 'Pick a section' : `Edit: ${sample?.label ?? sample?.name}`
  const changed =
    reverse || normalize || fadeIn || fadeOut || semis || targetBpm || sel[0] > 0.001 || sel[1] < duration - 0.001

  return (
    <Panel
      label="Editor"
      className="editor"
      head={
        <PanelHead chip={title}>
          <HeadLink on={playing === 'once'} disabled={busy === 'save'} onClick={() => void preview('once')}>
            ▸ Preview
          </HeadLink>
          <HeadLink on={playing === 'loop'} disabled={busy === 'save'} onClick={() => (playing === 'loop' ? stop() : void preview('loop'))}>
            ↻ Loop
          </HeadLink>
          <HeadLink onClick={() => (stop(), stopAllPlayback())}>Stop</HeadLink>
          <HeadLink
            onClick={() => {
              stop()
              onClose()
            }}
          >
            ✕ Close
          </HeadLink>
        </PanelHead>
      }
      bodyClassName="p-0"
    >
      {isPick && (
        <div className="flex flex-wrap items-center border-b border-line bg-white px-[8px] py-[3px]" role="group" aria-label="Pick from">
          <span className="pix mr-[4px] text-ink-2">From:</span>
          {PICK_SOURCES.map(([k, label]) => {
            const id = k === 'mix' ? 'mix' : stemFor(k)?.id
            return (
              <HeadLink key={k} on={source === id} disabled={!id || (k === 'mix' && !job.mix)} onClick={() => id && setSource(id)}>
                {label}
              </HeadLink>
            )
          })}
        </div>
      )}

      <div className="px-[8px] pt-[6px]">
        {long && (
          <>
            <div className="pix mb-[2px] text-ink-2">Whole {isPick ? 'song' : 'sound'}: drag to choose a section</div>
            <canvas
              ref={overRef}
              className="block h-[34px] w-full cursor-crosshair touch-none border border-line"
              aria-label="Whole song overview. Drag to choose a section."
              onPointerDown={(e) => onDown(e, 'over')}
              onPointerMove={(e) => onMove(e, 'over')}
              onPointerUp={() => onUp('over')}
            />
            <div className="pix mt-[6px] mb-[2px] text-ink-2">Close-up: drag the grey handles to fine-tune</div>
          </>
        )}
        <canvas
          ref={detailRef}
          className="block h-[110px] w-full cursor-crosshair touch-none border border-line"
          aria-label="Waveform. Drag the handles to trim, or drag across to choose a new section."
          onPointerDown={(e) => onDown(e, 'detail')}
          onPointerMove={(e) => onMove(e, 'detail')}
          onPointerUp={() => onUp('detail')}
        />
        {loadErr && <p className="mt-[4px] text-warn">{loadErr}</p>}
        <div className="mt-[4px] flex flex-wrap items-center gap-x-[14px] gap-y-[2px]">
          <span className="pix text-ink-2">
            Start {fmtSec(sel[0])} / End {fmtSec(sel[1])} / Length {selLen.toFixed(2)}s{barsLabel}
          </span>
          <span className="ml-auto flex flex-wrap items-center">
            {long && (
              <>
                <HeadLink onClick={() => fit(sel[0], sel[1])}>Zoom to selection</HeadLink>
                <HeadLink onClick={() => setView([0, duration])}>Zoom out</HeadLink>
              </>
            )}
            <HeadLink
              onClick={() => {
                setSel([0, duration])
                setView([0, duration])
              }}
            >
              Select all
            </HeadLink>
          </span>
        </div>
      </div>

      <div className="grid gap-x-[18px] gap-y-[6px] px-[8px] py-[8px] sm:grid-cols-2">
        <Row label={<Term k="snap">Snap to beat</Term>}>
          <label className="inline-flex items-center gap-[4px]" title={hasGrid ? '' : 'This sound has no beat grid (one-shots and chops)'}>
            <input type="checkbox" checked={snap && hasGrid} disabled={!hasGrid} onChange={(e) => setSnap(e.target.checked)} />
            {hasGrid ? (snap ? 'On' : 'Off') : 'No beat grid for this sound'}
          </label>
          {hasGrid && (
            <span className="ml-[8px] inline-flex items-center">
              <span className="pix mr-[2px] text-ink-2">Bars:</span>
              {[1, 2, 4, 8].map((n) => (
                <HeadLink key={n} on={barsLabel === ` (${n} bar${n > 1 ? 's' : ''})`} onClick={() => setBars(n)}>
                  {n}
                </HeadLink>
              ))}
            </span>
          )}
        </Row>
        <Row label="Flip">
          <HeadLink on={reverse} onClick={() => setReverse((r) => !r)}>
            {reverse ? '☑' : '☐'} Reverse
          </HeadLink>
          <HeadLink on={normalize} onClick={() => setNormalize((n) => !n)}>
            {normalize ? '☑' : '☐'} <Term k="normalize">Normalize</Term>
          </HeadLink>
        </Row>
        <Row label={<Term k="fade">Fade in</Term>}>
          {FADES.map(([ms, l]) => (
            <HeadLink key={ms} on={fadeIn === ms} onClick={() => setFadeIn(ms)}>
              {l}
            </HeadLink>
          ))}
        </Row>
        <Row label={<Term k="fade">Fade out</Term>}>
          {FADES.map(([ms, l]) => (
            <HeadLink key={ms} on={fadeOut === ms} onClick={() => setFadeOut(ms)}>
              {l}
            </HeadLink>
          ))}
        </Row>
        <Row label={<Term k="semitone">Pitch</Term>}>
          <HeadLink onClick={() => setSemis((s) => Math.max(-12, s - 1))} title="Down one semitone">
            − Down
          </HeadLink>
          <span className="inline-block min-w-[54px] text-center font-bold">
            {semis > 0 ? `+${semis}` : semis} st
          </span>
          <HeadLink onClick={() => setSemis((s) => Math.min(12, s + 1))} title="Up one semitone">
            + Up
          </HeadLink>
          {semis !== 0 && <HeadLink onClick={() => setSemis(0)}>Reset</HeadLink>}
          {keyNow && <span className="ml-[6px] text-ink-2">Key/note: {keyNow}</span>}
        </Row>
        <Row label={<Term k="timestretch">Stretch to BPM</Term>}>
          {srcBpm ? (
            <>
              <input
                type="number"
                min={30}
                max={300}
                step={1}
                inputMode="decimal"
                className="w-[64px] border border-line bg-white px-[4px] py-[1px]"
                placeholder={String(Math.round(srcBpm))}
                value={bpmText}
                onChange={(e) => setBpmText(e.target.value)}
                aria-label="Target BPM"
              />
              <span className="ml-[6px] text-ink-2">now {Math.round(srcBpm)} BPM, pitch stays the same</span>
              {bpmText && <HeadLink onClick={() => setBpmText('')}>Reset</HeadLink>}
            </>
          ) : (
            <span className="text-ink-2">Only for loops, stems and phrases (one-shots have no tempo).</span>
          )}
        </Row>
      </div>

      <div className="flex flex-wrap items-center gap-[8px] border-t border-line bg-white px-[8px] py-[6px]">
        <button type="button" className="btn pix" disabled={!!busy} onClick={() => void preview('once')}>
          {busy === 'preview' ? 'Rendering…' : '▸ Preview'}
        </button>
        <button
          type="button"
          className="btn pix"
          disabled={busy === 'save'}
          onClick={() => (playing === 'loop' ? stop() : void preview('loop'))}
        >
          {playing === 'loop' ? '■ Stop loop' : '↻ Loop preview'}
        </button>
        <button type="button" className="btn btn-accent pix" disabled={!!busy || !changed} onClick={() => void save()}>
          {busy === 'save' ? 'Saving…' : '+ Save as new sound'}
        </button>
        {msg && <span className={msg.ok ? 'text-ink' : 'text-warn'}>{msg.text}</span>}
        {!msg && <span className="text-ink-2">The original is never changed. Saving adds a copy to the kit.</span>}
      </div>
    </Panel>
  )
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-y-[2px]">
      <span className="pix w-[104px] shrink-0 text-ink-2">{label}</span>
      <span className="flex flex-wrap items-center">{children}</span>
    </div>
  )
}
