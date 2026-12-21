import { useCallback, useEffect, useState } from 'react'
import { api, APP_PIPELINE_VERSION, type ExportSettings, type Job } from './api'
import { Backdrop } from './components/Backdrop'
import { CategoryTiles, Footer, Header } from './components/Chrome'
import type { CategoryKey } from './components/Icons'
import { Panel, PanelHead } from './components/ui'
import { stopAllPlayback } from './components/Waveform'
import { DEFAULT_EXPORT, useHashRoute, useHealth, useHistory, useJob, useLocalStorage } from './hooks'
import { KitView } from './views/KitView'
import { AboutView, HistoryView } from './views/OtherViews'
import { PadsView } from './views/Pads'
import { stopAllPads } from './audio'
import { UploadView } from './views/UploadView'
import { inBrowser } from './mode'

export default function App() {
  const [[route, routeArg], go] = useHashRoute()
  const { health, down } = useHealth()

  const [historyTick, setHistoryTick] = useState(0)
  const [watching, setWatching] = useState<string | null>(null)
  // The kit last opened. Survives a page refresh.
  const [currentId, setCurrentId] = useLocalStorage<string | null>('crate.current', null)
  const [jobStatusKey, setJobStatusKey] = useState('')
  const { jobs, error: historyError } = useHistory(`${historyTick}-${jobStatusKey}`)
  // A song still being processed (e.g. started before a page refresh) shows on the upload page.
  const runningId = jobs?.find((j) => j.status === 'running' || j.status === 'queued')?.id ?? null
  const uploadJobId = watching ?? runningId
  const kitId = (route === 'kit' ? routeArg || currentId : route === 'upload' ? uploadJobId || currentId : currentId) || undefined
  const { job, error: jobError, refresh: refreshJob } = useJob(kitId)
  useEffect(() => setJobStatusKey(`${job?.id}-${job?.status}`), [job?.id, job?.status])

  const [filter, setFilter] = useState<CategoryKey | null>(null)
  const [exportSettings, setExportSettings] = useLocalStorage<ExportSettings>('crate.export', DEFAULT_EXPORT)
  const [favorites, setFavorites] = useLocalStorage<string[]>(`crate.favs.${kitId ?? 'none'}`, [])

  // Remember which kit the URL points at.
  useEffect(() => {
    if (route === 'kit' && routeArg && routeArg !== currentId) setCurrentId(routeArg)
  }, [route, routeArg, currentId, setCurrentId])

  // When a fresh upload finishes, jump straight to its kit.
  useEffect(() => {
    if (job && watching === job.id && job.status === 'done') {
      setWatching(null)
      go(`kit/${job.id}`)
    }
  }, [job, watching, go])

  useEffect(() => setFilter(null), [kitId])

  // Switching tabs (or kits) stops whatever is playing.
  useEffect(() => {
    stopAllPlayback()
    stopAllPads()
  }, [route, routeArg])

  const onUploaded = useCallback(
    (j: Job) => {
      setCurrentId(j.id)
      setHistoryTick((t) => t + 1)
      if (j.status === 'done') go(`kit/${j.id}`)
      else setWatching(j.id)
    },
    [go, setCurrentId],
  )

  const toggleFavorite = useCallback(
    (id: string) => setFavorites((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id])),
    [setFavorites],
  )

  const pickCategory = (k: CategoryKey | null) => {
    setFilter(k)
    if (route !== 'kit' && job) go(`kit/${job.id}`)
  }

  let main
  if (route === 'kit') {
    if (!kitId) {
      main = (
        <Panel label="Kits" head={<PanelHead chip="Kits" />} bodyClassName="p-[10px]">
          <p>
            No kit open yet. <a className="underline" href="#/upload">Drop in a track</a> or pick one from{' '}
            <a className="underline" href="#/history">History</a>.
          </p>
        </Panel>
      )
    } else if (jobError) {
      main = (
        <Panel label="Kits" head={<PanelHead chip="Error" />} bodyClassName="p-[10px]">
          <p className="text-warn">{jobError}</p>
        </Panel>
      )
    } else if (!job || job.id !== kitId) {
      main = <p className="pix text-ink-2">Loading…</p>
    } else {
      main = (
        <KitView
          job={job}
          health={health}
          filter={filter}
          exportSettings={exportSettings}
          setExportSettings={setExportSettings}
          favorites={favorites}
          toggleFavorite={toggleFavorite}
          onReanalyze={async (vocalOptions) => {
            await api.reanalyze(job.id, vocalOptions)
            refreshJob()
            setHistoryTick((t) => t + 1)
          }}
          onChanged={refreshJob}
        />
      )
    }
  } else if (route === 'history') {
    main = (
      <HistoryView
        jobs={jobs}
        error={historyError}
        onOpen={(id) => go(`kit/${id}`)}
        onChanged={() => setHistoryTick((t) => t + 1)}
      />
    )
  } else if (route === 'pads') {
    main = <PadsView job={job} />
  } else if (route === 'about') {
    main = <AboutView />
  } else {
    const active = job && job.id === uploadJobId && (job.id === watching || job.status !== 'done') ? job : null
    main = (
      <UploadView
        activeJob={active}
        health={health}
        recent={jobs}
        onUploaded={onUploaded}
        onOpen={(id) => go(`kit/${id}`)}
        onHistory={() => go('history')}
        onClearActive={() => setWatching(null)}
        onBatchUploaded={() => setHistoryTick((t) => t + 1)}
      />
    )
  }

  return (
    <>
      <Backdrop />
      <div className="mx-auto w-full max-w-[960px] px-[12px] pt-[40px] md:pt-[90px]">
        <Header route={route === 'kit' ? 'kit' : route} go={go} />
        {down && (
          <div className="panel" role="alert">
            <div className="p-[8px] text-warn">
              {inBrowser()
                ? "Crate Scraper's engine isn't answering. Refresh the page."
                : "Can't reach the Crate Scraper server. Make sure the start script is still running, then refresh."}
            </div>
            <div className="panel-tab pix">Status</div>
          </div>
        )}
        {health && !health.demucs && (
          <div className="panel" role="alert">
            <div className="p-[8px]">
              <span className="pix text-warn">▸ AI stem separation is off</span>
              <p className="mt-[2px]">
                {health.demucs_note} New songs will use the rough built-in splitter until this is fixed. The README explains
                how (section "Windows blocked PyTorch" or "Stems sound rough").
              </p>
            </div>
            <div className="panel-tab pix">Status</div>
          </div>
        )}
        {health && health.demucs && !health.gpu && health.gpu_note && health.engine !== 'browser' && (
          <div className="panel" role="alert">
            <div className="p-[8px]">
              <span className="pix text-warn">▸ Your graphics card isn't being used</span>
              <p className="mt-[2px]">
                {health.gpu_note} It only takes one download, and songs then split in seconds instead of minutes.
              </p>
            </div>
            <div className="panel-tab pix">Status</div>
          </div>
        )}
        {health && (health.pipeline_version ?? 1) < APP_PIPELINE_VERSION && (
          <div className="panel" role="alert">
            <div className="p-[8px] text-warn">
              An older Crate Scraper is still running in the background, so new features won't work. Close every Crate
              Scraper Terminal window (or press Ctrl+C in it), then run the start script again.
            </div>
            <div className="panel-tab pix">Status</div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-x-[16px] md:grid-cols-[1fr_84px] md:items-start">
          <main className="min-w-0">{main}</main>
          <aside className="order-first md:order-none">
            <CategoryTiles job={job?.status === 'done' ? job : null} active={filter} onPick={pickCategory} />
          </aside>
        </div>
        <Footer health={health} down={down} />
      </div>
    </>
  )
}
