import type { ExportSettings, Job } from '../api'
import { ShotPanel, type ShotSection } from './OneShots'

type Props = {
  job: Job
  exportSettings: ExportSettings
  favorites: string[]
  toggleFavorite: (id: string) => void
}

/** MELODIES panel: chord stabs and single notes (labeled with the chord / note), and 2-bar phrases. */
export function MelodiesPanel({ job, ...rest }: Props) {
  const all = job.samples.filter((s) => s.category === 'melodies')
  const sections: ShotSection[] = [
    { key: 'chords', label: 'Chords', term: 'chordstab', icon: 'melodies', samples: all.filter((s) => s.kind === 'melodyhit' && s.chord) },
    { key: 'notes', label: 'Single notes', icon: 'melodies', samples: all.filter((s) => s.kind === 'melodyhit' && !s.chord) },
    { key: 'phrases', label: 'Phrases', term: 'melody', icon: 'melodies', samples: all.filter((s) => s.kind !== 'melodyhit') },
  ].filter((s) => s.samples.length) as ShotSection[]
  if (!sections.length) return null
  return (
    <ShotPanel
      label="Melodies"
      sections={sections}
      job={job}
      {...rest}
      hint="+ From the melody stem. Chords are named (Am = A minor), phrases show the chords they play."
    />
  )
}

const FX_GROUPS: { key: string; label: string; term?: string; kinds: string[] }[] = [
  { key: 'rise', label: 'Risers and swells', term: 'riser', kinds: ['build', 'swell', 'revcymbal', 'fall'] },
  { key: 'edges', label: 'Intro and outro', kinds: ['intro', 'outro'] },
  { key: 'tex', label: 'Textures', term: 'texture', kinds: ['ambience', 'padfreeze'] },
]

/** FX panel: risers, noise swells, intro / outro and ambient textures. */
export function FxPanel({ job, ...rest }: Props) {
  const all = job.samples.filter((s) => s.category === 'fx')
  const order = (k?: string) => FX_GROUPS.flatMap((g) => g.kinds).indexOf(k ?? '')
  const sections: ShotSection[] = FX_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    term: g.term,
    icon: 'fx' as const,
    samples: all.filter((s) => g.kinds.includes(s.fx ?? '')).sort((a, b) => order(a.fx) - order(b.fx)),
  }))
  // sounds you edited from an FX land here too
  const other = all.filter((s) => !FX_GROUPS.some((g) => g.kinds.includes(s.fx ?? '')))
  if (other.length) sections.push({ key: 'yours', label: 'Your edits', icon: 'fx', samples: other })
  const shown = sections.filter((s) => s.samples.length)
  if (!shown.length) return null
  return (
    <ShotPanel
      label="FX"
      sections={shown}
      job={job}
      {...rest}
      hint="+ Swells and risers end right on a bar line: drop them in the bar before a new section."
    />
  )
}
