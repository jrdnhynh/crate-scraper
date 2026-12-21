import { useMemo, useState } from 'react'
import { api, type Job, type Sample } from '../api'
import { playOnce } from '../audio'
import { HeadLink, Panel, PanelHead, Term } from '../components/ui'
import { stopAllPlayback } from '../components/Waveform'
import { useEdit, type EditPreset } from './Editor'

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
function shift(name: string, semis: number) {
  const m = name.match(/^([A-G]#?)(.*)$/)
  if (!m || !NOTES.includes(m[1])) return name
  return NOTES[(NOTES.indexOf(m[1]) + semis + 120) % 12] + m[2]
}

type Idea = {
  id: string
  title: string
  text: string
  sample?: Sample
  preset?: EditPreset
  /** extra "try" buttons, e.g. each chord of a progression */
  tries?: { label: string; preset: EditPreset }[]
  link?: { href: string; label: string }
}

const GENRES: [string, number][] = [
  ['lo-fi', 80],
  ['boom bap', 90],
  ['R&B', 70],
  ['house', 124],
  ['trap', 140],
  ['drill', 142],
  ['drum & bass', 172],
  ['reggaeton', 95],
  ['afrobeats', 108],
]

function buildIdeas(job: Job): Idea[] {
  const info = job.info!
  const bpm = Math.round(info.bpm)
  const S = job.samples.filter((s) => !s.user)
  const best = (pred: (s: Sample) => boolean, by: (s: Sample) => number = (s) => -(s.rank ?? 0) + (s.loopable ?? 0) + (s.clean ?? 0)) =>
    S.filter(pred).sort((a, b) => by(b) - by(a))[0]
  const ideas: Idea[] = []
  const key = info.key_short

  const melLoop = best((s) => s.category === 'loops' && s.source === 'melody' && (s.bars ?? 0) >= 2) ?? best((s) => s.kind === 'melodyphrase')
  if (melLoop) {
    const t = Math.round(bpm * 0.85)
    ideas.push({
      id: 'dark',
      title: 'Slow it down and make it darker',
      text: `Take "${melLoop.label}", pitch it down 3 semitones (${key} becomes ${shift(key, -3)}) and slow it to ${t} BPM. Instant moody, lo-fi feel. Put new drums under it.`,
      sample: melLoop,
      preset: { semitones: -3, targetBpm: t },
    })
  }

  const drumLoop = best((s) => s.category === 'loops' && s.source === 'drums' && (s.bars ?? 0) >= 2)
  if (drumLoop) {
    ideas.push({
      id: 'half',
      title: 'Halftime drums',
      text: `Stretch "${drumLoop.label}" to ${Math.round(bpm / 2)} BPM. The groove turns slow and heavy without changing pitch. Lay a long 808 under it.`,
      sample: drumLoop,
      preset: { targetBpm: bpm / 2 },
    })
  }

  const phrase = best((s) => s.kind === 'phrase' && !s.variant)
  if (phrase) {
    ideas.push({
      id: 'revvox',
      title: 'Reverse vocal swell',
      text: `Reverse "${phrase.label}" and fade it in. It sucks into the next bar: put it right before the drop or a new section.`,
      sample: phrase,
      preset: { reverse: true, fadeIn: 1000 },
    })
  }

  // Prefer a stab on the song's home chord (or its relative), then the cleanest one.
  const rel = info.key_relative ? info.key_relative.replace(' minor', 'm').replace(' major', '') : ''
  const chord = best(
    (s) => s.kind === 'melodyhit' && !!s.chord,
    (s) => (s.key === key || s.key === rel ? 1 : 0) + (s.clean ?? 0),
  )
  if (chord?.key) {
    // Moving one stab keeps its quality (major stays major), so use the moves where that still
    // fits the key: I - IV - V - I for a major stab, i - iv - v - i for a minor one.
    const moves = [0, 5, 7, 0]
    const names = moves.map((m) => shift(chord.key!, m))
    ideas.push({
      id: 'prog',
      title: 'A chord progression from one stab',
      text: `Play "${chord.label}" as it is, then 5 semitones up, then 7 up, then back: ${names.join(' → ')}. Save the two pitched copies, put all three on pads and play one per bar.`,
      sample: chord,
      tries: [5, 7].map((m) => ({ label: `+${m} (${shift(chord.key!, m)})`, preset: { semitones: m } })),
    })
  }

  const full = best((s) => s.category === 'loops' && s.source === 'full' && (s.bars ?? 0) >= 2)
  if (full) {
    const g = GENRES.map(([name, t]) => ({ name, t, d: Math.abs(Math.log(t / bpm)) }))
      .filter((x) => x.d > 0.06 && x.d < 0.35)
      .sort((a, b) => a.d - b.d)[0]
    if (g) {
      ideas.push({
        id: 'genre',
        title: `Flip it into ${g.name}`,
        text: `${g.name[0].toUpperCase() + g.name.slice(1)} usually sits around ${g.t} BPM. Stretch "${full.label}" from ${bpm} to ${g.t} BPM and build a ${g.name} beat around it.`,
        sample: full,
        preset: { targetBpm: g.t },
      })
    }
  }

  const chop = best((s) => s.kind === 'chop' && !s.variant)
  if (chop) {
    ideas.push({
      id: 'chipmunk',
      title: 'Sped-up soul chop',
      text: `Pitch "${chop.label}" up 5 to 7 semitones for that bright, sped-up soul sound. Chop a few and play them as a new hook.`,
      sample: chop,
      preset: { semitones: 5 },
    })
    ideas.push({
      id: 'pads',
      title: 'Play the vocals like an instrument',
      text: `Open PADS and click CHOP MODE. The best 16 chops land on the pads; tap out a new melody. Stay on notes from ${info.key} and it'll sound right.`,
      link: { href: '#/pads', label: '▸ Open pads' },
    })
  }

  const root = key.replace('m', '')
  const bass = S.find((s) => s.category === '808s' && s.key === root)
  if (bass) {
    ideas.push({
      id: '808',
      title: 'Start the bassline on the root',
      text: `"${bass.label}" is the song's home note (${info.key}). Start your bassline on it and move to the 808s of the other chords.`,
      sample: bass,
    })
  }

  const riser = best((s) => s.fx === 'swell' || s.fx === 'revcymbal' || s.fx === 'build', () => 0)
  if (riser) {
    ideas.push({
      id: 'riser',
      title: 'Build into the drop',
      text: `Put "${riser.label}" in the bar before your drop so it ends right on beat 1. Mute the drums for that bar for even more impact.`,
      sample: riser,
    })
  }

  const tex = best((s) => s.fx === 'padfreeze' || s.fx === 'ambience', () => 0)
  if (tex) {
    ideas.push({
      id: 'bed',
      title: 'An ambient bed',
      text: `Loop "${tex.label}" quietly under the whole beat (around -18 dB) so the silence between the hits feels warm.`,
      sample: tex,
      preset: { fadeIn: 250, fadeOut: 250 },
    })
  }
  return ideas
}

/** SAMPLE FLIP IDEAS: concrete suggestions built from this kit's own sounds. */
export function FlipPanel({ job }: { job: Job }) {
  const ideas = useMemo(() => buildIdeas(job), [job])
  const [page, setPage] = useState(0)
  const [playing, setPlaying] = useState<string | null>(null)
  const ed = useEdit()
  if (!ideas.length) return null
  const PER = 4
  const pages = Math.ceil(ideas.length / PER)
  const shown = ideas.slice((page % pages) * PER, (page % pages) * PER + PER)

  const hear = async (s: Sample) => {
    if (playing === s.id) return stopAllPlayback()
    setPlaying(s.id)
    try {
      await playOnce(api.sampleUrl(job.id, s.id), () => setPlaying((c) => (c === s.id ? null : c)))
    } catch {
      setPlaying(null)
    }
  }

  return (
    <Panel
      label="Flip ideas"
      head={
        <PanelHead chip="Sample flip ideas">
          {pages > 1 && <HeadLink onClick={() => setPage((p) => p + 1)}>↻ More ideas</HeadLink>}
        </PanelHead>
      }
      bodyClassName="p-0"
    >
      <ol className="rows">
        {shown.map((idea, i) => (
          <li key={idea.id} className="grid grid-cols-[22px_1fr] gap-x-[8px] px-[8px] py-[6px]">
            <span className="pix pt-[2px] text-accent">{String((page % pages) * PER + i + 1).padStart(2, '0')}</span>
            <div className="min-w-0">
              <div className="font-bold">{idea.title}</div>
              <p className="text-ink-2">{idea.text}</p>
              <div className="mt-[3px] flex flex-wrap gap-x-[2px]">
                {idea.sample && (
                  <HeadLink on={playing === idea.sample.id} onClick={() => void hear(idea.sample!)}>
                    {playing === idea.sample.id ? 'Stop' : '▸ Hear the original'}
                  </HeadLink>
                )}
                {idea.sample && idea.preset && ed && (
                  <HeadLink onClick={() => ed.edit(idea.sample!.id, idea.preset)}>✎ Try it in the editor</HeadLink>
                )}
                {idea.sample &&
                  ed &&
                  idea.tries?.map((t) => (
                    <HeadLink key={t.label} onClick={() => ed.edit(idea.sample!.id, t.preset)}>
                      ✎ {t.label}
                    </HeadLink>
                  ))}
                {idea.link && <HeadLink href={idea.link.href}>{idea.link.label}</HeadLink>}
              </div>
            </div>
          </li>
        ))}
      </ol>
      <div className="bg-white px-[8px] py-[3px] text-ink-2">
        <span className="pix" style={{ whiteSpace: 'normal' }}>+ Ideas come from this song's own BPM, key and sounds. </span>
        <span className="text-[10px]">
          <Term k="flip">What's a flip?</Term>
        </span>
      </div>
    </Panel>
  )
}
