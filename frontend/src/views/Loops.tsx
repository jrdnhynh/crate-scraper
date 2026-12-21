import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api, fmtTime, type ExportSettings, type Job, type Sample } from '../api'
import { playOnce, preload } from '../audio'
import { CategoryIcon } from '../components/Icons'
import { HeadLink, Panel, PanelHead, Term } from '../components/ui'
import { stopAllPlayback, PeaksThumb } from '../components/Waveform'
import { EditLinks } from './Editor'

const SOURCES = [
  ['all', 'All'],
  ['full', 'Full'],
  ['drums', 'Drums'],
  ['bass', 'Bass'],
  ['melody', 'Melody'],
  ['vocals', 'Vocals'],
] as const
const BARS = [0, 1, 2, 4, 8]

type Props = {
  job: Job
  exportSettings: ExportSettings
  favorites: string[]
  toggleFavorite: (id: string) => void
}

/** LOOPS panel: plays each loop on repeat so you can hear how well it loops. */
export function LoopsPanel({ job, exportSettings, favorites, toggleFavorite }: Props) {
  const all = job.samples.filter((s) => s.category === 'loops')
  const [source, setSource] = useState<string>('all')
  const [bars, setBars] = useState(0)
  const [playing, setPlaying] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const stopRef = useRef<(() => void) | null>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())

  const list = all
    .filter((s) => (source === 'all' || s.source === source) && (!bars || s.bars === bars))
    .sort((a, b) => (b.loopable ?? 0) - (a.loopable ?? 0))

  useEffect(() => {
    preload(list.slice(0, 6).map((s) => api.sampleUrl(job.id, s.id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id, source, bars])

  useEffect(() => () => stopRef.current?.(), [])

  if (!all.length) return null
  const sel = list.find((s) => s.id === selected) ?? list[0]

  async function toggle(s: Sample) {
    setSelected(s.id)
    if (playing === s.id) {
      stopAllPlayback()
      return
    }
    stopRef.current?.()
    setPlaying(s.id)
    try {
      stopRef.current = await playOnce(
        api.sampleUrl(job.id, s.id),
        () => setPlaying((cur) => (cur === s.id ? null : cur)),
        true,
      )
    } catch {
      setPlaying(null)
    }
  }

  function step(delta: number) {
    if (!list.length) return
    const i = Math.max(0, list.findIndex((s) => s.id === sel?.id))
    const next = list[(i + delta + list.length) % list.length]
    setSelected(next.id)
    rowRefs.current.get(next.id)?.focus()
    if (playing) {
      setPlaying(null)
      void toggle(next)
    }
  }

  function onKey(e: KeyboardEvent, s: Sample) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      void toggle(s)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected(s.id)
      step(e.key === 'ArrowDown' ? 1 : -1)
    }
  }

  const has = (src: string) => src === 'all' || all.some((s) => s.source === src)
  const hasBars = (b: number) => !b || all.some((s) => s.bars === b && (source === 'all' || s.source === source))

  return (
    <Panel
      label="Loops"
      head={
        <PanelHead chip={`Loops (${all.length})`}>
          <HeadLink on={!!playing} onClick={() => sel && void toggle(sel)}>
            {playing ? 'Stop' : 'Play'}
          </HeadLink>
          <HeadLink onClick={() => step(-1)}>Prev</HeadLink>
          <HeadLink onClick={() => step(1)}>Next</HeadLink>
          {sel && (
            <HeadLink on={favorites.includes(sel.id)} onClick={() => toggleFavorite(sel.id)}>
              ★ Fav
            </HeadLink>
          )}
        </PanelHead>
      }
      bodyClassName="p-0"
    >
      <div className="flex flex-wrap items-center gap-x-[10px] gap-y-[2px] border-b border-line bg-white px-[8px] py-[3px]">
        <div className="flex flex-wrap items-center" role="group" aria-label="Loop source">
          <span className="pix mr-[4px] text-ink-2">From:</span>
          {SOURCES.map(([k, label]) => (
            <HeadLink key={k} on={source === k} disabled={!has(k)} onClick={() => setSource(k)}>
              {label}
            </HeadLink>
          ))}
        </div>
        <div className="flex flex-wrap items-center" role="group" aria-label="Loop length">
          <span className="pix mr-[4px] text-ink-2">Bars:</span>
          {BARS.map((b) => (
            <HeadLink key={b} on={bars === b} disabled={!hasBars(b)} onClick={() => setBars(b)}>
              {b ? String(b) : 'All'}
            </HeadLink>
          ))}
        </div>
      </div>

      <div className="scroll max-h-[560px]">
        {list.length === 0 && <p className="px-[8px] py-[8px] text-ink-2">No loops match. Try another filter.</p>}
        <div className="rows">
          {list.map((s) => {
            const isPlaying = playing === s.id
            const fav = favorites.includes(s.id)
            const pct = Math.round((s.loopable ?? 0) * 100)
            return (
              <div
                key={s.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(s.id, el)
                  else rowRefs.current.delete(s.id)
                }}
                role="button"
                tabIndex={0}
                aria-pressed={isPlaying}
                aria-label={`${isPlaying ? 'Stop' : 'Loop'} ${s.label}`}
                className={`grid cursor-pointer grid-cols-[22px_1fr_auto] items-center gap-x-[8px] border-l-2 px-[8px] py-[4px] outline-none focus-visible:bg-white sm:grid-cols-[22px_170px_1fr_auto] ${
                  sel?.id === s.id ? 'border-slate' : 'border-transparent'
                }`}
                onClick={() => void toggle(s)}
                onKeyDown={(e) => onKey(e, s)}
              >
                <span className={isPlaying ? 'text-accent' : 'text-ink-3'} aria-hidden="true">
                  <CategoryIcon k="loops" size={18} />
                </span>
                <div className="min-w-0">
                  <div className="truncate font-bold" title={s.name}>
                    {s.label}
                  </div>
                  <div className="pix text-ink-2" title="How smoothly the end flows back into the start">
                    {fmtTime(s.duration)} / {pct}% loopable
                  </div>
                </div>
                <div className="relative col-span-3 row-start-2 mt-[3px] h-[28px] overflow-hidden bg-white sm:col-span-1 sm:row-start-auto sm:mt-0">
                  <PeaksThumb peaks={s.peaks} width={400} height={28} />
                  {isPlaying && (
                    <span
                      className="sweep absolute top-0 bottom-0 w-px bg-accent"
                      style={{ animationDuration: `${s.duration}s`, animationIterationCount: 'infinite' }}
                    />
                  )}
                </div>
                <div className="flex gap-x-[2px]" onClick={(e) => e.stopPropagation()}>
                  <HeadLink on={isPlaying} onClick={() => void toggle(s)}>
                    {isPlaying ? 'Stop' : 'Loop'}
                  </HeadLink>
                  <HeadLink href={api.sampleDownloadUrl(job.id, s.id, exportSettings)} download title={`Download ${s.name}`}>
                    ▸ WAV
                  </HeadLink>
                  <HeadLink on={fav} onClick={() => toggleFavorite(s.id)} title={fav ? 'Remove from favorites' : 'Add to favorites'}>
                    {fav ? '★' : '☆'}
                  </HeadLink>
                  <EditLinks s={s} />
                </div>
              </div>
            )
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-[6px] bg-white px-[8px] py-[3px] text-ink-2">
        <span className="pix" style={{ whiteSpace: 'normal' }}>
          + Click a loop to hear it repeat. Best loops are at the top. All are {Math.round(job.info?.bpm ?? 0)} BPM.{' '}
        </span>
        <span className="text-[10px]">
          <Term k="loop">What's a loop?</Term>
        </span>
      </div>
    </Panel>
  )
}
