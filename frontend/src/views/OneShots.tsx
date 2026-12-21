import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, fmtTime, type ExportSettings, type Job, type Sample } from '../api'
import { playOnce, preload } from '../audio'
import { CATEGORIES } from '../categories'
import { CategoryIcon, type CategoryKey } from '../components/Icons'
import { HeadLink, Panel, PanelHead, Term } from '../components/ui'
import { stopAllPlayback, PeaksThumb } from '../components/Waveform'
import { EditLinks } from './Editor'

export const ONESHOT_KEYS: CategoryKey[] = ['kicks', 'snares', 'claps', 'hats', 'openhats', 'cymbals', 'percussion', '808s']

type Props = {
  job: Job
  filter: CategoryKey | null
  exportSettings: ExportSettings
  favorites: string[]
  toggleFavorite: (id: string) => void
}

export type ShotSection = { key: string; label: string; term?: string; icon: CategoryKey; samples: Sample[] }

/** The ONE-SHOTS panel: drum hits and 808s, one sub-section per category. */
export function OneShotsPanel({ job, filter, exportSettings, favorites, toggleFavorite }: Props) {
  const sections = CATEGORIES.filter((c) => ONESHOT_KEYS.includes(c.key) && (!filter || filter === c.key))
    .map((c) => ({ key: c.key, label: c.label, term: c.term, icon: c.key, samples: job.samples.filter((s) => s.category === c.key) }))
    .filter((c) => c.samples.length)
  return (
    <ShotPanel
      label="One-shots"
      sections={sections}
      job={job}
      exportSettings={exportSettings}
      favorites={favorites}
      toggleFavorite={toggleFavorite}
    />
  )
}

/** A panel of short sounds in sections; click a row to hear it instantly. */
export function ShotPanel({
  label,
  sections,
  job,
  exportSettings,
  favorites,
  toggleFavorite,
  headExtra,
  top,
  hint = '+ Click a row to hear it. Arrow keys move up and down.',
}: {
  label: string
  sections: ShotSection[]
  job: Job
  exportSettings: ExportSettings
  favorites: string[]
  toggleFavorite: (id: string) => void
  headExtra?: ReactNode
  top?: ReactNode
  hint?: string
}) {
  const flat = sections.flatMap((s) => s.samples)

  const [selected, setSelected] = useState<string | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const stopRef = useRef<(() => void) | null>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())

  useEffect(() => {
    preload(flat.map((s) => api.sampleUrl(job.id, s.id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id, flat.length])

  if (!flat.length) return null
  const sel = flat.find((s) => s.id === selected) ?? flat[0]

  async function play(s: Sample) {
    setSelected(s.id)
    stopRef.current?.()
    setPlaying(s.id)
    try {
      stopRef.current = await playOnce(api.sampleUrl(job.id, s.id), () =>
        setPlaying((cur) => (cur === s.id ? null : cur)),
      )
    } catch {
      setPlaying(null)
    }
  }

  function step(delta: number, focus = false) {
    const i = flat.findIndex((s) => s.id === sel.id)
    const next = flat[(i + delta + flat.length) % flat.length]
    void play(next)
    if (focus) rowRefs.current.get(next.id)?.focus()
  }

  function onKey(e: KeyboardEvent, s: Sample) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      void play(s)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected(s.id)
      const i = flat.findIndex((x) => x.id === s.id)
      const next = flat[(i + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length]
      rowRefs.current.get(next.id)?.focus()
      void play(next)
    }
  }

  return (
    <Panel
      label={label}
      head={
        <PanelHead chip={`${label} (${flat.length})`}>
          <HeadLink on={!!playing} onClick={() => void play(sel)}>
            Play
          </HeadLink>
          <HeadLink onClick={() => stopAllPlayback()}>Stop</HeadLink>
          <HeadLink onClick={() => step(-1)}>Prev</HeadLink>
          <HeadLink onClick={() => step(1)}>Next</HeadLink>
          <HeadLink on={favorites.includes(sel.id)} onClick={() => toggleFavorite(sel.id)}>
            ★ Fav
          </HeadLink>
          {headExtra}
        </PanelHead>
      }
      bodyClassName="p-0"
    >
      {top}
      <div className="scroll max-h-[640px]">
        {sections.map((sec) => (
          <section key={sec.key} aria-label={sec.label}>
            <div className="sticky top-0 z-10 flex items-center gap-[6px] border-b border-line bg-white px-[8px] py-[3px]">
              <span className="pix text-slate">▸ {sec.label}</span>
              <span className="pix text-ink-3">({sec.samples.length})</span>
              {sec.term && (
                <span className="ml-auto text-[10px] text-ink-2">
                  <Term k={sec.term}>what's this?</Term>
                </span>
              )}
            </div>
            <div className="rows">
              {sec.samples.map((s) => (
                <OneShotRow
                  key={s.id}
                  s={s}
                  icon={sec.icon}
                  job={job}
                  exportSettings={exportSettings}
                  selected={sel.id === s.id}
                  playing={playing === s.id}
                  fav={favorites.includes(s.id)}
                  onPlay={() => void play(s)}
                  onStop={() => stopAllPlayback()}
                  onFav={() => toggleFavorite(s.id)}
                  onKey={(e) => onKey(e, s)}
                  rowRef={(el) => {
                    if (el) rowRefs.current.set(s.id, el)
                    else rowRefs.current.delete(s.id)
                  }}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className="bg-white px-[8px] py-[3px] text-ink-2">
        <span className="pix" style={{ whiteSpace: 'normal' }}>{hint}</span>
      </div>
    </Panel>
  )
}

function OneShotRow({
  s,
  icon,
  job,
  exportSettings,
  selected,
  playing,
  fav,
  onPlay,
  onStop,
  onFav,
  onKey,
  rowRef,
}: {
  s: Sample
  icon: CategoryKey
  job: Job
  exportSettings: ExportSettings
  selected: boolean
  playing: boolean
  fav: boolean
  onPlay: () => void
  onStop: () => void
  onFav: () => void
  onKey: (e: KeyboardEvent) => void
  rowRef: (el: HTMLDivElement | null) => void
}) {
  const meta = [fmtTime(s.duration)]
  if (s.note) meta.unshift(s.note)
  else if (s.key && s.kind !== 'oneshot') meta.unshift(s.key)
  if (s.bpm && s.kind !== 'phrase') meta.splice(meta.length - 1, 0, `${Math.round(s.bpm)} BPM`)
  if (s.clean != null) meta.push(`${Math.round(s.clean * 100)}% clean`)
  return (
    <div
      ref={rowRef}
      role="button"
      tabIndex={0}
      aria-label={`Play ${s.label ?? s.name}`}
      aria-pressed={playing}
      className={`grid cursor-pointer grid-cols-[22px_1fr_auto] items-center gap-x-[8px] border-l-2 px-[8px] py-[4px] outline-none focus-visible:bg-white sm:grid-cols-[22px_150px_1fr_auto] ${
        selected ? 'border-slate' : 'border-transparent'
      }`}
      onClick={onPlay}
      onKeyDown={onKey}
    >
      <span className={playing ? 'text-accent' : 'text-ink-3'} aria-hidden="true">
        <CategoryIcon k={icon} size={18} />
      </span>
      <div className="min-w-0">
        <div className="truncate font-bold" title={s.name}>
          {s.label ?? s.name}
        </div>
        <div className="pix truncate text-ink-2">{meta.join(' / ')}</div>
      </div>
      <div className="relative col-span-3 row-start-2 mt-[3px] h-[26px] overflow-hidden bg-white sm:col-span-1 sm:row-start-auto sm:mt-0">
        <PeaksThumb peaks={s.peaks} width={300} height={26} />
        {playing && (
          <span
            className="sweep absolute top-0 bottom-0 w-px bg-accent"
            style={{ animationDuration: `${Math.max(0.05, s.duration)}s` }}
          />
        )}
      </div>
      <div className="flex gap-x-[2px]" onClick={(e) => e.stopPropagation()}>
        <HeadLink on={playing} onClick={playing ? onStop : onPlay}>
          {playing ? 'Stop' : 'Play'}
        </HeadLink>
        <HeadLink href={api.sampleDownloadUrl(job.id, s.id, exportSettings)} download title={`Download ${s.name}`}>
          ▸ WAV
        </HeadLink>
        <HeadLink on={fav} onClick={onFav} title={fav ? 'Remove from favorites' : 'Add to favorites'}>
          {fav ? '★' : '☆'}
        </HeadLink>
        <EditLinks s={s} />
      </div>
    </div>
  )
}
