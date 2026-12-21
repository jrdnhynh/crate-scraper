import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { api, fmtTime, type Job, type Sample } from '../api'
import { audioContext, loadBuffer, Metronome, playPad, stopAllPads } from '../audio'
import { CATEGORIES } from '../categories'
import { CategoryIcon, type CategoryKey } from '../components/Icons'
import { useLocalStorage } from '../hooks'
import { HeadLink, Panel, PanelHead, Term } from '../components/ui'

export const PAD_KEYS = ['1', '2', '3', '4', 'Q', 'W', 'E', 'R', 'A', 'S', 'D', 'F', 'Z', 'X', 'C', 'V']
const KEY_TO_PAD = new Map(PAD_KEYS.map((k, i) => [k.toLowerCase(), i]))
const DRAG_TYPE = 'application/x-crate-sample'

type Assignments = (string | null)[] // sample id per pad

/** Browser filter groups for the sound list. */
const GROUPS: { key: string; label: string; match: (s: Sample) => boolean }[] = [
  { key: 'drums', label: 'Drums', match: (s) => ['kicks', 'snares', 'claps', 'hats', 'openhats', 'cymbals', 'percussion'].includes(s.category) },
  { key: '808s', label: '808s', match: (s) => s.category === '808s' },
  { key: 'chops', label: 'Vox chops', match: (s) => s.kind === 'chop' },
  { key: 'phrases', label: 'Phrases', match: (s) => s.kind === 'phrase' },
  { key: 'loops', label: 'Loops', match: (s) => s.category === 'loops' },
  { key: 'stems', label: 'Stems', match: (s) => s.category === 'stems' },
]

function iconFor(s: Sample): CategoryKey {
  return (CATEGORIES.find((c) => c.key === s.category)?.key ?? 'fx') as CategoryKey
}

function shortName(s: Sample): string {
  if (s.kind === 'chop') return `${s.label ?? 'Chop'}${s.note ? ` ${s.note}` : ''}`
  return s.label ?? s.name
}

export function PadsView({ job }: { job: Job | null }) {
  if (!job || job.status !== 'done') {
    return (
      <Panel label="Pads" head={<PanelHead chip="Pads" />} bodyClassName="p-[10px]">
        <p>
          Open a kit first: <a className="underline" href="#/upload">drop in a track</a> or pick one from{' '}
          <a className="underline" href="#/history">History</a>. Its sounds will show up here, ready to put on the pads.
        </p>
      </Panel>
    )
  }
  return <PadPlayer key={job.id} job={job} />
}

function PadPlayer({ job }: { job: Job }) {
  const byId = useMemo(() => new Map(job.samples.map((s) => [s.id, s])), [job.samples])
  const [pads, setPads] = useLocalStorage<Assignments>(`crate.pads.${job.id}`, Array(16).fill(null))
  const [lit, setLit] = useState<Set<number>>(new Set())
  const [armed, setArmed] = useState<string | null>(null) // sound picked in the browser, waiting for a pad
  const [group, setGroup] = useState('drums')
  const [overPad, setOverPad] = useState<number | null>(null)
  const [metroOn, setMetroOn] = useState(false)
  const [beat, setBeat] = useState<number | null>(null)
  const [bpm, setBpm] = useState(Math.round(job.info?.bpm ?? 90))
  const metro = useRef<Metronome | null>(null)
  const bpb = job.info?.beats_per_bar ?? 4

  const padSample = (i: number) => (pads[i] ? byId.get(pads[i]!) ?? null : null)

  // Decode everything on the pads ahead of time so hits are instant.
  useEffect(() => {
    for (const id of pads) if (id && byId.has(id)) void loadBuffer(api.sampleUrl(job.id, id)).catch(() => {})
  }, [pads, byId, job.id])

  const flash = useCallback((i: number) => {
    setLit((l) => new Set(l).add(i))
    window.setTimeout(
      () =>
        setLit((l) => {
          const n = new Set(l)
          n.delete(i)
          return n
        }),
      110,
    )
  }, [])

  const hit = useCallback(
    (i: number) => {
      flash(i)
      const id = pads[i]
      if (id && byId.has(id)) playPad(i, api.sampleUrl(job.id, id))
    },
    [pads, byId, job.id, flash],
  )

  const assign = (i: number, id: string | null) =>
    setPads((p) => {
      const n = [...p]
      n[i] = id
      return n
    })

  // Keyboard: 1-4 / Q-R / A-F / Z-V
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return
      const i = KEY_TO_PAD.get(e.key.toLowerCase())
      if (i === undefined) {
        if (e.key === 'Escape') setArmed(null)
        return
      }
      e.preventDefault()
      hit(i)
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [hit])

  // Metronome
  useEffect(() => {
    const m = new Metronome()
    m.onBeat = (b) => {
      setBeat(b)
      window.setTimeout(() => setBeat((cur) => (cur === b ? null : cur)), 120)
    }
    metro.current = m
    return () => {
      m.stop()
      stopAllPads()
    }
  }, [])
  useEffect(() => {
    const m = metro.current
    if (!m) return
    m.bpm = Math.min(300, Math.max(30, bpm || 90))
    m.beatsPerBar = bpb
    if (metroOn) m.start()
    else m.stop()
  }, [metroOn, bpm, bpb])

  // Quick fills
  const chopMode = () => {
    const chops = job.samples
      .filter((s) => s.kind === 'chop' && !s.variant)
      .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
      .slice(0, 16)
    setPads(Array.from({ length: 16 }, (_, i) => chops[i]?.id ?? null))
  }
  const drumMode = () => {
    const take = (cat: string, n: number) => job.samples.filter((s) => s.category === cat).slice(0, n).map((s) => s.id)
    const fill = [
      ...take('kicks', 2), ...take('snares', 2), ...take('claps', 1), ...take('hats', 2), ...take('openhats', 1),
      ...take('cymbals', 1), ...take('percussion', 3), ...take('808s', 4),
    ].slice(0, 16)
    setPads(Array.from({ length: 16 }, (_, i) => fill[i] ?? null))
  }
  const hasChops = job.samples.some((s) => s.kind === 'chop')
  const hasDrums = job.samples.some((s) => GROUPS[0].match(s))

  // Drag and drop
  const onDragStartSample = (e: DragEvent, id: string, fromPad?: number) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ id, fromPad }))
    e.dataTransfer.setData('text/plain', id)
    e.dataTransfer.effectAllowed = fromPad === undefined ? 'copy' : 'move'
  }
  const onDropPad = (e: DragEvent, i: number) => {
    e.preventDefault()
    setOverPad(null)
    const raw = e.dataTransfer.getData(DRAG_TYPE)
    if (!raw) return
    const { id, fromPad } = JSON.parse(raw) as { id: string; fromPad?: number }
    if (!byId.has(id)) return
    setPads((p) => {
      const n = [...p]
      if (fromPad !== undefined && fromPad !== i) n[fromPad] = p[i] // swap pads
      n[i] = id
      return n
    })
    void loadBuffer(api.sampleUrl(job.id, id)).catch(() => {})
  }

  const list = job.samples.filter(GROUPS.find((g) => g.key === group)!.match)

  return (
    <div className="grid grid-cols-1 gap-x-[16px] md:grid-cols-[auto_1fr] md:items-start">
      <Panel
        label="Pads"
        head={
          <PanelHead chip="Pads">
            <HeadLink disabled={!hasChops} onClick={chopMode} title="Put the 16 best vocal chops on the pads">
              Chop mode
            </HeadLink>
            <HeadLink disabled={!hasDrums} onClick={drumMode} title="Fill the pads with kicks, snares, hats, percussion and 808s">
              Drum kit
            </HeadLink>
            <HeadLink onClick={() => setPads(Array(16).fill(null))}>Clear</HeadLink>
          </PanelHead>
        }
      >
        {armed && (
          <div className="mb-[4px] flex items-center gap-[6px] bg-white px-[6px] py-[3px]" role="status">
            <span className="pix text-accent">▸ Click a pad to put "{shortName(byId.get(armed)!)}" on it</span>
            <HeadLink onClick={() => setArmed(null)}>Cancel</HeadLink>
          </div>
        )}
        <div
          className="grid w-full max-w-[356px] grid-cols-4 gap-[4px] select-none"
          role="group"
          aria-label="Pads. Play with keys 1 to 4, Q to R, A to F and Z to V."
          onPointerDown={() => audioContext()}
        >
          {PAD_KEYS.map((k, i) => {
            const s = padSample(i)
            const isLit = lit.has(i)
            return (
              <div
                key={k}
                role="button"
                tabIndex={0}
                aria-label={`Pad ${k}${s ? `: ${shortName(s)}` : ', empty'}`}
                draggable={!!s}
                onDragStart={(e) => s && onDragStartSample(e, s.id, i)}
                onDragOver={(e) => {
                  e.preventDefault()
                  setOverPad(i)
                }}
                onDragLeave={() => setOverPad((o) => (o === i ? null : o))}
                onDrop={(e) => onDropPad(e, i)}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  if (armed) {
                    assign(i, armed)
                    setArmed(null)
                    return
                  }
                  hit(i)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (armed) {
                      assign(i, armed)
                      setArmed(null)
                    } else hit(i)
                  }
                }}
                className={`group relative aspect-square cursor-pointer border-[3px] outline-none focus-visible:border-slate ${
                  overPad === i || armed ? 'border-white bg-panel-alt' : 'border-white'
                } ${isLit ? '!bg-accent' : s ? 'bg-tile' : 'bg-panel'}`}
              >
                <span className={`pix absolute top-[2px] left-[3px] ${isLit ? 'text-white' : s ? 'text-white' : 'text-ink-3'}`}>{k}</span>
                {s && (
                  <>
                    <span className="absolute top-[3px] right-[3px] text-white opacity-70" aria-hidden="true">
                      <CategoryIcon k={iconFor(s)} size={14} />
                    </span>
                    <span className="absolute right-[3px] bottom-[2px] left-[3px] truncate text-[10px] leading-[12px] text-white">
                      {shortName(s)}
                    </span>
                    <button
                      type="button"
                      className="pix absolute top-[14px] right-[2px] hidden bg-white px-[2px] text-ink group-hover:block"
                      title="Clear this pad"
                      aria-label={`Clear pad ${k}`}
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        assign(i, null)
                      }}
                    >
                      ×
                    </button>
                  </>
                )}
              </div>
            )
          })}
        </div>

        {/* Metronome */}
        <div className="mt-[8px] flex flex-wrap items-center gap-[8px] bg-white px-[6px] py-[4px]">
          <button type="button" className={`btn pix ${metroOn ? 'btn-accent' : ''}`} onClick={() => setMetroOn((m) => !m)}>
            {metroOn ? '■ Metronome on' : '▸ Metronome'}
          </button>
          <label className="flex items-center gap-[4px]">
            <span className="pix text-ink-2">
              <Term k="bpm">BPM</Term>
            </span>
            <input
              type="number"
              min={30}
              max={300}
              value={bpm}
              onChange={(e) => setBpm(Number(e.target.value))}
              className="w-[52px] border border-line bg-white px-[3px] py-[1px] text-[11px]"
            />
          </label>
          {bpm !== Math.round(job.info?.bpm ?? bpm) && (
            <HeadLink onClick={() => setBpm(Math.round(job.info?.bpm ?? 90))}>Song BPM</HeadLink>
          )}
          <div className="ml-auto flex gap-[3px]" aria-hidden="true">
            {Array.from({ length: bpb }, (_, b) => (
              <span key={b} className={`h-[8px] w-[8px] ${beat === b ? (b === 0 ? 'bg-accent' : 'bg-slate') : 'bg-panel'}`} />
            ))}
          </div>
        </div>
        <p className="mt-[6px] max-w-[356px] text-ink-2">
          Play with the keys shown on the pads, or click them. Drag a sound from the list onto a pad, or drag one pad
          onto another to swap them.
        </p>
      </Panel>

      <Panel
        label="Sounds"
        head={<PanelHead chip={`Sounds (${list.length})`} />}
        bodyClassName="p-0"
      >
        <div className="flex flex-wrap items-center border-b border-line bg-white px-[8px] py-[3px]" role="group" aria-label="Sound type">
          {GROUPS.map((g) => (
            <HeadLink key={g.key} on={group === g.key} disabled={!job.samples.some(g.match)} onClick={() => setGroup(g.key)}>
              {g.label}
            </HeadLink>
          ))}
        </div>
        <ul className="rows scroll max-h-[440px]">
          {list.map((s) => (
            <li
              key={s.id}
              draggable
              onDragStart={(e) => onDragStartSample(e, s.id)}
              className={`flex cursor-grab items-center gap-[6px] px-[8px] py-[3px] ${armed === s.id ? 'outline outline-1 outline-accent' : ''}`}
            >
              <span className="text-ink-3" aria-hidden="true">
                <CategoryIcon k={iconFor(s)} size={16} />
              </span>
              <span className="min-w-0 flex-1 truncate" title={s.name}>
                <span className="font-bold">{shortName(s)}</span>{' '}
                <span className="pix text-ink-2">{fmtTime(s.duration)}</span>
              </span>
              <HeadLink onClick={() => playPad(99, api.sampleUrl(job.id, s.id))}>Play</HeadLink>
              <HeadLink on={armed === s.id} onClick={() => setArmed(armed === s.id ? null : s.id)} title="Then click a pad">
                + Pad
              </HeadLink>
            </li>
          ))}
        </ul>
        <div className="bg-white px-[8px] py-[3px]">
          <span className="pix text-ink-2">+ Drag onto a pad, or click + pad then a pad</span>
        </div>
      </Panel>
    </div>
  )
}
