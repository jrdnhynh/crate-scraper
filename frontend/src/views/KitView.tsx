import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, APP_PIPELINE_VERSION, fmtTime, type VocalOptions, type ExportSettings, type Health, type Job, type Sample } from '../api'
import { CATEGORIES } from '../categories'
import { CategoryIcon, type CategoryKey } from '../components/Icons'
import { HeadLink, Marker, Panel, PanelHead, Stat, Term } from '../components/ui'
import { stopAllPlayback, Waveform, type WaveformHandle } from '../components/Waveform'
import { LoopsPanel } from './Loops'
import { VoxPanel } from './Vox'
import { ONESHOT_KEYS, OneShotsPanel } from './OneShots'
import { JobProgress } from './UploadView'
import { useLocalStorage } from '../hooks'
import { EditContext, EditLinks, EditorPanel, type EditPreset } from './Editor'
import { FxPanel, MelodiesPanel } from './Extras'
import { FlipPanel } from './Flip'

type Props = {
  job: Job
  health: Health | null
  filter: CategoryKey | null
  exportSettings: ExportSettings
  setExportSettings: (s: ExportSettings) => void
  favorites: string[]
  toggleFavorite: (sampleId: string) => void
  onReanalyze: (vocalOptions?: VocalOptions) => Promise<void>
  /** Sounds were added or deleted in the editor: reload the kit. */
  onChanged: () => void
}

export function KitView({
  job,
  health,
  filter,
  exportSettings,
  setExportSettings,
  favorites,
  toggleFavorite,
  onReanalyze,
  onChanged,
}: Props) {
  const [advanced, setAdvanced] = useState(false)
  // Categories left out of "Download kit" (remembered for every kit).
  const [excluded, setExcluded] = useLocalStorage<string[]>('crate.exclude', [])
  const [updating, setUpdating] = useState(false)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const reanalyze = async () => {
    setUpdating(true)
    setUpdateError(null)
    try {
      await onReanalyze()
    } catch (e) {
      setUpdateError((e as Error).message)
    } finally {
      setUpdating(false)
    }
  }

  const [editing, setEditing] = useState<{ source: string; preset?: EditPreset; nonce: number } | null>(null)
  const editSource = editing?.source ?? null
  const setEditSource = useCallback(
    (source: string | null) => setEditing((e) => (source ? { source, nonce: (e?.nonce ?? 0) + 1 } : null)),
    [],
  )
  const flipRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const editApi = useMemo(
    () => ({
      edit: (source: string, preset?: EditPreset) => {
        stopAllPlayback()
        setEditing((e) => ({ source, preset, nonce: (e?.nonce ?? 0) + 1 }))
        window.setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
      },
      remove: (s: Sample) => {
        if (!window.confirm(`Delete "${s.label ?? s.name}"? This only removes a sound you made.`)) return
        stopAllPlayback()
        api
          .deleteSample(job.id, s.id)
          .then(onChanged)
          .catch((e: Error) => window.alert(e.message))
      },
    }),
    [job.id, onChanged],
  )
  // Close the editor when its sound goes away (deleted, or a different kit).
  useEffect(() => {
    if (editSource && editSource !== 'mix' && !job.samples.some((s) => s.id === editSource)) setEditSource(null)
  }, [editSource, job.samples, setEditSource])
  useEffect(() => setEditSource(null), [job.id, setEditSource])

  if (job.status !== 'done') {
    return (
      <Panel label="Kits" head={<PanelHead chip={job.status === 'error' ? 'Error' : 'Loading'} />} bodyClassName="p-0">
        <JobProgress job={job} health={health} />
      </Panel>
    )
  }

  const info = job.info!
  const favIds = favorites.filter((id) => job.samples.some((s) => s.id === id))
  const groups = CATEGORIES.filter((c) => !ONESHOT_KEYS.includes(c.key) && !['loops', 'vocals', 'picks', 'melodies', 'fx'].includes(c.key))
    .map((c) => ({ ...c, samples: job.samples.filter((s) => s.category === c.key) }))
    .filter((g) => g.samples.length && (!filter || g.key === filter))
  const picks = job.samples.filter((s) => s.category === 'picks')
  const present = CATEGORIES.filter((c) => job.samples.some((s) => s.category === c.key))
  const included = present.filter((c) => !excluded.includes(c.key)).map((c) => c.key as string)
  const kitHref = api.kitUrl(job.id, exportSettings, undefined, included.length < present.length ? included : undefined)
  const outdated = (job.pipeline_version ?? 1) < APP_PIPELINE_VERSION

  return (
    <EditContext.Provider value={editApi}>
    <div>
      <Panel
        label="Info"
        head={
          <PanelHead chip="Info">
            <HeadLink href={kitHref} download>
              ▸ Download kit
            </HeadLink>
            <HeadLink onClick={() => flipRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              ★ Flip ideas
            </HeadLink>
            <HeadLink on={advanced} onClick={() => setAdvanced((a) => !a)}>
              {advanced ? '- Advanced' : '+ Advanced'}
            </HeadLink>
          </PanelHead>
        }
        bodyClassName="p-[10px]"
      >
        <h1 className="display mb-[12px] text-[30px] break-words sm:text-[40px]">{job.title}</h1>
        <div className="flex flex-wrap gap-x-[26px] gap-y-[10px]">
          <Stat label="BPM" term="bpm" value={info.bpm} />
          <Stat
            label="Key"
            term="key"
            value={
              <>
                {info.key}
                {info.key_relative && (
                  <span className="ml-[6px] text-[11px] font-normal text-ink-2" title="Same notes, different home note. Either key works when matching samples.">
                    (or {info.key_relative})
                  </span>
                )}
              </>
            }
          />
          <Stat label="Time sig" term="timesig" value={info.time_signature} />
          <Stat label="Length" value={fmtTime(info.duration)} />
          <Stat label="Sounds" value={job.samples.length} />
        </div>

        {job.separation?.method === 'rough' && (
          <div className="mt-[10px] border-l-2 border-warn bg-white px-[8px] py-[5px]" role="note">
            <span className="pix text-warn">▸ Rough stems</span>
            <p className="mt-[2px]">{job.separation.note}</p>
            {health?.demucs && (
              <div className="mt-[4px] flex items-center gap-[8px]">
                <span>Demucs is working now.</span>
                <button type="button" className="btn pix" disabled={updating} onClick={() => void reanalyze()}>
                  {updating ? 'Starting…' : '+ Redo stems with Demucs'}
                </button>
              </div>
            )}
          </div>
        )}

        {outdated && (
          <div className="mt-[10px] flex flex-wrap items-center gap-[8px] border-l-2 border-accent bg-white px-[8px] py-[5px]" role="note">
            <span>
              This kit was made with an older version of Crate Scraper. Update it to add the newest sounds (chords, melodies, FX and textures). The
              stems are re-used, so it only takes a moment.
            </span>
            <button type="button" className="btn pix" disabled={updating} onClick={() => void reanalyze()}>
              {updating ? 'Starting…' : '+ Update kit'}
            </button>
          </div>
        )}
        {updateError && <p className="mt-[6px] text-warn">{updateError}</p>}

        <div className="mt-[12px] flex flex-wrap gap-[6px]">
          {included.length > 0 ? (
            <a className="btn btn-accent pix" href={kitHref} download>
              ▸ Download kit (.zip){included.length < present.length ? ` / ${included.length} of ${present.length} kinds` : ''}
            </a>
          ) : (
            <span className="btn pix" aria-disabled="true">Nothing picked to download (see + Advanced)</span>
          )}
          {favIds.length > 0 && (
            <a className="btn pix" href={api.kitUrl(job.id, exportSettings, favIds)} download>
              ★ Download favorites only ({favIds.length})
            </a>
          )}
        </div>

        {advanced && (
          <div className="mt-[12px] grid gap-[8px] border-t border-white pt-[10px] sm:grid-cols-2">
            <fieldset>
              <legend className="pix mb-[4px] text-ink-2">
                <Term k="samplerate">Sample rate</Term>
              </legend>
              {([44100, 48000] as const).map((sr) => (
                <label key={sr} className="mr-[12px] inline-flex items-center gap-[4px]">
                  <input
                    type="radio"
                    name="sr"
                    checked={exportSettings.sr === sr}
                    onChange={() => setExportSettings({ ...exportSettings, sr })}
                  />
                  {sr === 44100 ? '44.1 kHz (default)' : '48 kHz'}
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend className="pix mb-[4px] text-ink-2">
                <Term k="bitdepth">Bit depth</Term>
              </legend>
              {([24, 16] as const).map((bits) => (
                <label key={bits} className="mr-[12px] inline-flex items-center gap-[4px]">
                  <input
                    type="radio"
                    name="bits"
                    checked={exportSettings.bits === bits}
                    onChange={() => setExportSettings({ ...exportSettings, bits })}
                  />
                  {bits}-bit{bits === 24 ? ' (default)' : ''}
                </label>
              ))}
            </fieldset>
            <fieldset className="sm:col-span-2">
              <legend className="pix mb-[4px] text-ink-2">Include in the kit download</legend>
              <div className="flex flex-wrap gap-x-[12px] gap-y-[2px]">
                {present.map((c) => (
                  <label key={c.key} className="inline-flex items-center gap-[4px]">
                    <input
                      type="checkbox"
                      checked={!excluded.includes(c.key)}
                      onChange={(e) =>
                        setExcluded((x) => (e.target.checked ? x.filter((k) => k !== c.key) : [...x, c.key]))
                      }
                    />
                    {c.label}
                  </label>
                ))}
              </div>
              <p className="mt-[2px] text-ink-2">Stems are the biggest files. Leave them out for a smaller zip.</p>
            </fieldset>
            <p className="text-ink-2 sm:col-span-2">
              Engine: {job.separation?.method === 'demucs' ? 'Demucs htdemucs' : 'rough built-in splitter'} on{' '}
              {({ webgpu: 'GPU (WebGPU)', wasm: 'CPU', cuda: 'GPU' } as Record<string, string>)[job.separation?.device ?? ''] ?? job.separation?.device.toUpperCase()}. Analysis took {job.elapsed ?? '?'}s. BPM and key are written into each
              file's tags.{' '}
              <button type="button" className="underline" disabled={updating} onClick={() => void reanalyze()}>
                Re-analyze this song
              </button>
            </p>
          </div>
        )}
      </Panel>

      <div ref={editorRef} className="scroll-mt-[8px]">
        {editSource && (
          <EditorPanel
            job={job}
            source={editSource}
            preset={editing?.preset}
            nonce={editing?.nonce}
            setSource={setEditSource}
            onClose={() => setEditSource(null)}
            onSaved={() => onChanged()}
          />
        )}
      </div>

      {job.mix && !filter && <MixPanel job={job} onPick={() => editApi.edit('mix')} />}

      {groups.map((g) => (
        <SampleList
          key={g.key}
          job={job}
          title={g.label}
          term={g.term}
          icon={g.key}
          samples={g.samples}
          exportSettings={exportSettings}
          favorites={favorites}
          toggleFavorite={toggleFavorite}
        />
      ))}

      <OneShotsPanel
        job={job}
        filter={filter}
        exportSettings={exportSettings}
        favorites={favorites}
        toggleFavorite={toggleFavorite}
      />

      {(!filter || filter === 'vocals') && (
        <VoxPanel
          job={job}
          exportSettings={exportSettings}
          favorites={favorites}
          toggleFavorite={toggleFavorite}
          onReanalyze={onReanalyze}
        />
      )}

      {(!filter || filter === 'loops') && (
        <LoopsPanel job={job} exportSettings={exportSettings} favorites={favorites} toggleFavorite={toggleFavorite} />
      )}

      {(!filter || filter === 'melodies') && (
        <MelodiesPanel job={job} exportSettings={exportSettings} favorites={favorites} toggleFavorite={toggleFavorite} />
      )}

      {(!filter || filter === 'fx') && (
        <FxPanel job={job} exportSettings={exportSettings} favorites={favorites} toggleFavorite={toggleFavorite} />
      )}

      {!filter && (
        <div ref={flipRef} className="scroll-mt-[8px]">
          <FlipPanel job={job} />
        </div>
      )}

      {(!filter || filter === 'picks') && picks.length > 0 && (
        <SampleList
          job={job}
          title="My Picks"
          term="pick"
          icon="picks"
          samples={picks}
          exportSettings={exportSettings}
          favorites={favorites}
          toggleFavorite={toggleFavorite}
        />
      )}
    </div>
    </EditContext.Provider>
  )
}

function MixPanel({ job, onPick }: { job: Job; onPick: () => void }) {
  const wf = useRef<WaveformHandle>(null)
  const [playing, setPlaying] = useState(false)
  const onPlaying = useCallback((p: boolean) => setPlaying(p), [])
  return (
    <Panel
      label="Full song"
      head={
        <PanelHead chip="Full song">
          <HeadLink on={playing} onClick={() => wf.current?.play()}>
            Play
          </HeadLink>
          <HeadLink onClick={() => wf.current?.stop()}>Stop</HeadLink>
          <HeadLink onClick={onPick} title="Drag across the song to grab any part of it as a new sound">
            ✎ Pick a section
          </HeadLink>
        </PanelHead>
      }
    >
      <div className="bg-white px-[6px] py-[4px]">
        <Waveform
          ref={wf}
          url={api.mixUrl(job.id)}
          peaks={job.mix!.peaks}
          duration={job.mix!.duration}
          height={46}
          onPlayingChange={onPlaying}
        />
      </div>
    </Panel>
  )
}

function SampleList({
  job,
  title,
  term,
  icon,
  samples,
  exportSettings,
  favorites,
  toggleFavorite,
}: {
  job: Job
  title: string
  term?: string
  icon: CategoryKey
  samples: Sample[]
  exportSettings: ExportSettings
  favorites: string[]
  toggleFavorite: (id: string) => void
}) {
  const [selected, setSelected] = useState(0)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const refs = useRef(new Map<string, WaveformHandle>())
  const sel = samples[Math.min(selected, samples.length - 1)]

  const playIndex = (i: number) => {
    const s = samples[(i + samples.length) % samples.length]
    setSelected((i + samples.length) % samples.length)
    refs.current.get(s.id)?.play()
  }

  const onPlaying = useMemo(() => {
    const m = new Map<string, (p: boolean) => void>()
    for (const s of samples) m.set(s.id, (p) => setPlayingId((cur) => (p ? s.id : cur === s.id ? null : cur)))
    return m
  }, [samples])

  return (
    <Panel
      label={title}
      head={
        <PanelHead
          chip={
            <span className="inline-flex items-center gap-[4px]">
              {title} ({samples.length})
            </span>
          }
        >
          <HeadLink on={!!playingId} onClick={() => playIndex(selected)}>
            Play
          </HeadLink>
          <HeadLink onClick={() => stopAllPlayback()}>Stop</HeadLink>
          <HeadLink onClick={() => playIndex(selected - 1)}>Prev</HeadLink>
          <HeadLink onClick={() => playIndex(selected + 1)}>Next</HeadLink>
          <HeadLink on={favorites.includes(sel.id)} onClick={() => toggleFavorite(sel.id)}>
            ★ Fav
          </HeadLink>
        </PanelHead>
      }
      bodyClassName="p-0"
    >
      <div className="scroll max-h-[560px]">
        <ul className="rows">
          {samples.map((s, i) => {
            const fav = favorites.includes(s.id)
            const isSel = i === selected
            return (
              <li
                key={s.id}
                className={`grid grid-cols-[26px_1fr] gap-x-[8px] gap-y-[4px] border-l-2 px-[8px] py-[6px] sm:grid-cols-[26px_170px_1fr] ${
                  isSel ? 'border-slate' : 'border-transparent'
                }`}
                onClick={() => setSelected(i)}
              >
                <span className="mt-[1px] text-ink-3" aria-hidden="true">
                  <CategoryIcon k={icon} size={20} />
                </span>
                <div className="min-w-0">
                  <div className="flex items-baseline gap-[6px]">
                    <span className="truncate font-bold">{s.label ?? s.name}</span>
                    {s.silent && <span className="pix text-ink-3">(near silent)</span>}
                  </div>
                  <div className="pix text-ink-2">
                    {s.bpm ? `${Math.round(s.bpm)} BPM / ` : ''}
                    {s.key ? `${s.key} / ` : ''}
                    {fmtTime(s.duration)}
                  </div>
                  <div className="mt-[3px] flex flex-wrap gap-x-[2px]">
                    <HeadLink on={playingId === s.id} onClick={() => refs.current.get(s.id)?.toggle()}>
                      {playingId === s.id ? 'Stop' : 'Play'}
                    </HeadLink>
                    <HeadLink href={api.sampleDownloadUrl(job.id, s.id, exportSettings)} download title={s.name}>
                      ▸ WAV
                    </HeadLink>
                    <HeadLink on={fav} onClick={() => toggleFavorite(s.id)} title={fav ? 'Remove from favorites' : 'Add to favorites'}>
                      {fav ? '★' : '☆'}
                    </HeadLink>
                    <EditLinks s={s} />
                  </div>
                </div>
                <div className="col-span-2 self-center bg-white px-[4px] py-[2px] sm:col-span-1">
                  <Waveform
                    ref={(h) => {
                      if (h) refs.current.set(s.id, h)
                      else refs.current.delete(s.id)
                    }}
                    url={api.sampleUrl(job.id, s.id)}
                    peaks={s.peaks}
                    duration={s.duration}
                    height={38}
                    onPlayingChange={onPlaying.get(s.id)}
                  />
                </div>
                <div className="col-span-2 truncate text-[10px] text-ink-2 sm:col-span-3 sm:col-start-2">
                  {s.path}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
      {term && (
        <div className="bg-white px-[8px] py-[3px] text-ink-2">
          <Marker>
            What's a <Term k={term}>{title.toLowerCase().replace(/^my /, '').replace(/s$/, '')}</Term>?
          </Marker>
        </div>
      )}
    </Panel>
  )
}
