import { useEffect, useRef, useState } from 'react'
import { ACCEPTED, api, fmtDate, type Health, type Job, type JobSummary } from '../api'
import { useLocalStorage } from '../hooks'
import { HeadLink, Marker, Panel, PanelHead, ProgressBar, Term } from '../components/ui'

const STEPS = [
  { at: 0, label: 'Reading your track' },
  { at: 3, label: 'Separating vocals, drums, bass and melody' },
  { at: 70, label: 'Finding the tempo and key' },
  { at: 78, label: 'Saving stems' },
  { at: 84, label: 'Finding and sorting drum hits' },
  { at: 90, label: 'Pulling 808 and bass notes' },
  { at: 92, label: 'Cutting loops on the beat' },
  { at: 94, label: 'Chopping the vocals' },
  { at: 96, label: 'Finding chords and melodies' },
  { at: 98, label: 'Making FX and textures' },
  { at: 99, label: 'Packing your kit' },
]

/** The "photo" area with the big typewriter headline, shared by the drop zone and the progress view. */
function Sky({ word, caption, drag }: { word: string; caption: string; drag?: boolean }) {
  return (
    <div className={`sky relative h-[210px] overflow-hidden sm:h-[230px] ${drag ? 'drag' : ''}`}>
      <div className="display absolute top-[34px] left-[16px] text-[44px] sm:text-[64px]">{word}</div>
      <div className="absolute top-[108px] left-[22px] text-ink sm:top-[112px]">
        <Marker>{caption}</Marker>
      </div>
      <span className="absolute top-[106px] left-[6px] pix text-white sm:top-[110px]">+</span>
      <span className="absolute top-[106px] right-[8px] pix text-white sm:top-[110px]">+</span>
    </div>
  )
}

export function JobProgress({ job, health }: { job: Job; health: Health | null }) {
  const current = [...STEPS].reverse().find((s) => job.progress >= s.at) ?? STEPS[0]
  const failed = job.status === 'error'
  return (
    <div>
      <Sky word={failed ? 'hmm.' : 'working.'} caption={job.title} />
      <div className="bg-white p-[10px]">
        {failed ? (
          <div className="flex flex-col gap-[6px]">
            <span className="pix text-warn">▸ Couldn't finish this one</span>
            <p>{job.error}</p>
          </div>
        ) : (
          <>
            <ProgressBar value={job.progress} label={job.status === 'queued' ? 'Waiting in line…' : job.step} />
            <ol className="mt-[10px] flex flex-col gap-[3px]">
              {STEPS.map((s) => {
                const done = job.progress > s.at && s !== current
                const now = s === current
                return (
                  <li key={s.label} className={now ? 'text-ink' : done ? 'text-ink-2' : 'text-ink-3'}>
                    <span className="pix">
                      {done ? '+ ' : now ? '▸ ' : '  '}
                      {s.label}
                    </span>
                  </li>
                )
              })}
            </ol>
            {health && !health.gpu && health.engine === 'browser' && (
              <p className="mt-[10px] text-ink-2">
                {health.gpu_note} Expect roughly 2 to 5 minutes per minute of music. The first song also downloads the AI
                model (about 90 MB).
              </p>
            )}
            {health && health.gpu && health.engine === 'browser' && (
              <p className="mt-[10px] text-ink-2">
                <Term k="separation">Stem separation</Term> runs on your graphics card. The first song also downloads the AI
                model (about 90 MB); after that it's saved in your browser.
              </p>
            )}
            {health && !health.gpu && health.engine !== 'browser' && (
              <p className="mt-[10px] text-ink-2">
                {health.gpu_note ? (
                  <>
                    {health.gpu_note} Until then <Term k="separation">stem separation</Term> runs on your CPU.
                  </>
                ) : (
                  <>
                    No NVIDIA GPU found, so <Term k="separation">stem separation</Term> runs on your CPU.
                  </>
                )}{' '}
                Expect roughly 1 to 3 minutes per minute of music. The first song also downloads the AI model (about 80 MB).
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export function UploadView({
  activeJob,
  health,
  recent,
  onUploaded,
  onOpen,
  onHistory,
  onClearActive,
  onBatchUploaded,
}: {
  activeJob: Job | null
  health: Health | null
  recent: JobSummary[] | null
  onUploaded: (job: Job) => void
  onOpen: (id: string) => void
  onHistory: () => void
  onClearActive: () => void
  onBatchUploaded: () => void
}) {
  const [batch, setBatch] = useLocalStorage<string[]>('crate.batch', [])
  const input = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  const [uploading, setUploading] = useState<number | null>(null)
  const [uploadName, setUploadName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const inBatch = !!activeJob && batch.includes(activeJob.id)
  const busy = activeJob && (activeJob.status === 'queued' || activeJob.status === 'running')
  const showProgress = activeJob && activeJob.status !== 'done' && !inBatch

  const okFile = (f: File) => ACCEPTED.includes(f.name.slice(f.name.lastIndexOf('.')).toLowerCase())

  async function handleFiles(list: FileList | File[] | null | undefined) {
    const files = Array.from(list ?? [])
    if (!files.length) return
    const good = files.filter(okFile)
    const bad = files.filter((f) => !okFile(f))
    if (!good.length) {
      setError(`"${bad[0].name}" isn't a file Crate Scraper can open. Use WAV, FLAC, MP3, AIFF or M4A.`)
      return
    }
    setError(bad.length ? `Skipped ${bad.map((f) => `"${f.name}"`).join(', ')}: not WAV, FLAC, MP3, AIFF or M4A.` : null)
    if (good.length === 1 && !(inBatch && busy)) {
      setUploading(0)
      try {
        onUploaded(await api.upload(good[0], (f) => setUploading(f * 100)))
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setUploading(null)
      }
      return
    }
    // Batch: upload one after another; the server works through them in order.
    const ids: string[] = []
    for (let i = 0; i < good.length; i++) {
      setUploading(0)
      setUploadName(`${good[i].name} (${i + 1} of ${good.length})`)
      try {
        const job = await api.upload(good[i], (f) => setUploading(f * 100))
        ids.push(job.id)
        setBatch((b) => (b.includes(job.id) ? b : [...b, job.id]))
      } catch (e) {
        setError(`${good[i].name}: ${(e as Error).message}`)
      }
    }
    setUploading(null)
    setUploadName(null)
    onBatchUploaded()
  }

  return (
    <div className="grid grid-cols-1 gap-x-[16px] md:grid-cols-[1fr_270px] md:items-start">
      <div className="min-w-0">
      <Panel
        label="Upload"
        head={
          <PanelHead chip={showProgress ? (activeJob.status === 'error' ? 'Error' : 'Loading') : 'Drop zone'}>
            {showProgress && !busy && <HeadLink onClick={onClearActive}>+ Try another</HeadLink>}
            {!showProgress && <HeadLink onClick={() => input.current?.click()}>Browse</HeadLink>}
            <HeadLink onClick={onHistory}>History</HeadLink>
          </PanelHead>
        }
        bodyClassName="p-0"
      >
        {showProgress ? (
          <JobProgress job={activeJob} health={health} />
        ) : (
          <div
            role="button"
            tabIndex={0}
            aria-label="Drop a song here, or press Enter to choose a file"
            className="cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-slate"
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
            onDragOver={(e) => {
              e.preventDefault()
              setDrag(true)
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDrag(false)
              void handleFiles(e.dataTransfer.files)
            }}
          >
            <Sky word="drop a track." caption="WAV / FLAC / MP3 / AIFF / M4A" drag={drag} />
            <div className="flex min-h-[38px] items-center bg-white px-[10px] py-[8px]">
              {uploading != null ? (
                <div className="w-full">
                  <ProgressBar value={uploading} label={uploadName ? `Uploading ${uploadName}…` : 'Uploading…'} />
                </div>
              ) : (
                <Marker>Or click to browse. Drop several songs at once to queue them up.</Marker>
              )}
            </div>
          </div>
        )}
        {error && (
          <div className="border-t border-line bg-white px-[10px] py-[6px] text-warn" role="alert">
            {error}
          </div>
        )}
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPTED.join(',') + ',audio/*'}
          className="hidden"
          onChange={(e) => {
            void handleFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </Panel>
      {batch.length > 0 && <BatchPanel ids={batch} onOpen={onOpen} onClear={() => setBatch([])} onAdd={() => input.current?.click()} />}
      </div>

      <div>
        <Panel label="Info" head={<PanelHead chip="How it works" />} bodyClassName="p-0">
          <ol className="rows">
            {[
              ['Drop a song', 'Any track you ripped from a CD you own.'],
              ['Wait a moment', 'It gets split into stems and measured for tempo and key.'],
              ['Preview & download', 'Listen to every sound, then grab the whole kit as a .zip.'],
            ].map(([t, d], i) => (
              <li key={t} className="px-[8px] py-[6px]">
                <div className="font-bold">
                  {String(i + 1).padStart(2, '0')}. {t}
                </div>
                <div className="text-ink-2">{d}</div>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel label="Recent" head={<PanelHead chip="Recent kits"><HeadLink onClick={onHistory}>All</HeadLink></PanelHead>} bodyClassName="p-0">
          {recent && recent.length > 0 ? (
            <ul className="rows">
              {recent.slice(0, 4).map((j) => (
                <li key={j.id}>
                  <button type="button" className="block w-full px-[8px] py-[5px] text-left hover:bg-white" onClick={() => onOpen(j.id)}>
                    <div className="truncate font-bold">{j.title}</div>
                    <div className="pix text-ink-2">
                      {j.status === 'done' ? `${j.bpm} BPM / ${j.key ?? '?'}` : j.status} / {fmtDate(j.created_at)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-[8px] py-[6px] text-ink-2">Nothing yet. Your kits will show up here.</p>
          )}
        </Panel>
      </div>
    </div>
  )
}

/** BATCH: every song from a multi-file drop, with live progress. */
function BatchPanel({ ids, onOpen, onClear, onAdd }: { ids: string[]; onOpen: (id: string) => void; onClear: () => void; onAdd: () => void }) {
  const [jobs, setJobs] = useState<JobSummary[] | null>(null)
  useEffect(() => {
    let alive = true
    let t: number | undefined
    const tick = async () => {
      try {
        const all = await api.jobs()
        if (!alive) return
        setJobs(all)
        const pending = all.some((j) => ids.includes(j.id) && (j.status === 'queued' || j.status === 'running'))
        t = window.setTimeout(tick, pending ? 1500 : 6000)
      } catch {
        t = window.setTimeout(tick, 4000)
      }
    }
    void tick()
    return () => {
      alive = false
      window.clearTimeout(t)
    }
  }, [ids])
  const rows = ids.map((id) => jobs?.find((j) => j.id === id)).filter(Boolean) as JobSummary[]
  const done = rows.filter((j) => j.status === 'done').length
  const allDone = rows.length > 0 && rows.every((j) => j.status === 'done' || j.status === 'error')
  return (
    <Panel
      label="Batch"
      head={
        <PanelHead chip={`Batch (${done} of ${ids.length} done)`}>
          <HeadLink onClick={onAdd}>+ Add songs</HeadLink>
          <HeadLink onClick={onClear} disabled={!allDone} title={allDone ? 'Clear this list (the kits stay in History)' : 'Wait until every song is done'}>
            Clear list
          </HeadLink>
        </PanelHead>
      }
      bodyClassName="p-0"
    >
      <ul className="rows">
        {rows.map((j) => (
          <li key={j.id} className="grid grid-cols-[1fr_auto] items-center gap-x-[10px] px-[8px] py-[5px]">
            <div className="min-w-0">
              <div className="truncate font-bold">{j.title}</div>
              {j.status === 'done' ? (
                <div className="pix text-ink-2">
                  {j.bpm} BPM / {j.key ?? '?'} / {j.sample_count} sounds
                </div>
              ) : j.status === 'error' ? (
                <div className="text-warn">{j.error}</div>
              ) : j.status === 'queued' ? (
                <div className="pix text-ink-2">Waiting in line…</div>
              ) : (
                <ProgressBar value={j.progress} label={j.step || 'Working…'} />
              )}
            </div>
            <HeadLink disabled={j.status !== 'done'} onClick={() => onOpen(j.id)}>
              ▸ Open kit
            </HeadLink>
          </li>
        ))}
        {!rows.length && <li className="px-[8px] py-[5px] text-ink-2">Loading…</li>}
      </ul>
      <div className="bg-white px-[8px] py-[3px] text-ink-2">
        <span className="pix" style={{ whiteSpace: 'normal' }}>
          + Songs are done one at a time. You can keep browsing kits meanwhile.
        </span>
      </div>
    </Panel>
  )
}
