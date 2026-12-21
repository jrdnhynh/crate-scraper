import { useState } from 'react'
import type { ExportSettings, Job, VocalOptions } from '../api'
import { HeadLink, Term } from '../components/ui'
import { ShotPanel, type ShotSection } from './OneShots'

type Props = {
  job: Job
  exportSettings: ExportSettings
  favorites: string[]
  toggleFavorite: (id: string) => void
  onReanalyze: (opts: VocalOptions) => Promise<void>
}

const OPTION_TEXT: { key: keyof VocalOptions; label: string; help: string }[] = [
  {
    key: 'tune',
    label: 'Tune chops to song key',
    help: 'Nudges each chop onto the nearest note of the song’s scale, so any chop sounds right over the beat.',
  },
  { key: 'reverse', label: 'Add reverse versions', help: 'Adds a backwards copy of every chop and phrase. Great for swells and transitions.' },
  {
    key: 'shift12',
    label: 'Pitch-shifted versions (+/-12 semitones)',
    help: 'Adds a copy one octave up (chipmunk) and one octave down (deep) of every chop.',
  },
]

/** VOX CHOPS panel: short syllable chops (sorted best first) and longer phrases. */
export function VoxPanel({ job, exportSettings, favorites, toggleFavorite, onReanalyze }: Props) {
  const current: VocalOptions = { tune: false, reverse: false, shift12: false, ...(job.vocal_options ?? {}) }
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<VocalOptions>(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [version, setVersion] = useState<'all' | 'orig' | 'rev' | 'up12' | 'down12'>('all')
  const allVox = job.samples.filter((s) => s.category === 'vocals')
  const hasVariant = (v: string) => allVox.some((s) => s.variant === v)
  const vox = allVox.filter((s) => version === 'all' || (version === 'orig' ? !s.variant : s.variant === version))
  const all: ShotSection[] = [
    { key: 'chops', label: 'Chops', term: 'chop', icon: 'vocals', samples: vox.filter((s) => s.kind === 'chop') },
    { key: 'phrases', label: 'Phrases', icon: 'vocals', samples: vox.filter((s) => s.kind === 'phrase') },
  ]
  const sections = all.filter((s) => s.samples.length)
  if (!sections.length) return null

  const changed = OPTION_TEXT.some((o) => draft[o.key] !== current[o.key])
  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
      await onReanalyze(draft)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <ShotPanel
      label="Vox chops"
      sections={sections}
      job={job}
      exportSettings={exportSettings}
      favorites={favorites}
      toggleFavorite={toggleFavorite}
      hint="+ Chops are sorted best first. The note is in each file name."
      headExtra={
        <HeadLink on={open} onClick={() => setOpen((o) => !o)}>
          {open ? '- Options' : '+ Options'}
        </HeadLink>
      }
      top={
        <>
        {(hasVariant('rev') || hasVariant('up12')) && (
          <div className="flex flex-wrap items-center border-b border-line bg-white px-[8px] py-[3px]" role="group" aria-label="Versions">
            <span className="pix mr-[4px] text-ink-2">Show:</span>
            {(
              [
                ['all', 'All versions', true],
                ['orig', 'Originals', true],
                ['rev', 'Reversed', hasVariant('rev')],
                ['up12', '+12', hasVariant('up12')],
                ['down12', '-12', hasVariant('down12')],
              ] as const
            ).map(([k, label, ok]) => (
              <HeadLink key={k} on={version === k} disabled={!ok} onClick={() => setVersion(k)}>
                {label}
              </HeadLink>
            ))}
          </div>
        )}
        {open && (
          <div className="border-b border-line bg-white px-[8px] py-[6px]">
            <div className="flex flex-col gap-[4px]">
              {OPTION_TEXT.map((o) => (
                <label key={o.key} className="flex items-start gap-[6px]">
                  <input
                    type="checkbox"
                    className="mt-[2px]"
                    checked={draft[o.key]}
                    onChange={(e) => setDraft({ ...draft, [o.key]: e.target.checked })}
                  />
                  <span>
                    <span className="font-bold">{o.label}</span>
                    <span className="text-ink-2"> {o.help}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="mt-[6px] flex items-center gap-[8px]">
              <button type="button" className="btn pix" disabled={!changed || busy} onClick={() => void apply()}>
                {busy ? 'Remaking…' : '▸ Remake vox chops'}
              </button>
              <span className="text-ink-2">
                Takes a few seconds. Uses the saved <Term k="stem">stems</Term>.
              </span>
            </div>
            {error && <p className="mt-[4px] text-warn">{error}</p>}
          </div>
        )}
        </>
      }
    />
  )
}
