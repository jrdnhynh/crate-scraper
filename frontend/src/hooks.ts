import { useCallback, useEffect, useState } from 'react'
import { api, type ExportSettings, type Health, type Job, type JobSummary } from './api'

/** Tiny hash router: #/upload, #/kit/<id>, #/history, #/pads, #/about */
export function useHashRoute(): [string[], (path: string) => void] {
  const read = () => (window.location.hash.replace(/^#\/?/, '') || 'upload').split('/')
  const [parts, setParts] = useState(read)
  useEffect(() => {
    const on = () => setParts(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const go = useCallback((path: string) => {
    window.location.hash = '/' + path
  }, [])
  return [parts, go]
}

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const read = (): T => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  }
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read() }))
  // The key can change (e.g. favorites are stored per kit): reload when it does.
  const current = state.key === key ? state.value : read()
  if (state.key !== key) setState({ key, value: current })

  const setValue = useCallback(
    (v: T | ((p: T) => T)) =>
      setState((s) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(s.value) : v
        try {
          localStorage.setItem(s.key, JSON.stringify(next))
        } catch {
          /* storage full or disabled */
        }
        return { key: s.key, value: next }
      }),
    [],
  )
  return [current, setValue]
}

/** Fetch a job and keep polling while it's still being processed. */
export function useJob(id: string | undefined) {
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const refresh = useCallback(() => setNonce((n) => n + 1), [])
  useEffect(() => {
    if (!id) return
    let alive = true
    let timer: number | undefined
    setError(null)
    const tick = async () => {
      try {
        const j = await api.job(id)
        if (!alive) return
        setJob(j)
        if (j.status === 'queued' || j.status === 'running') timer = window.setTimeout(tick, 800)
      } catch (e) {
        if (alive) setError((e as Error).message)
      }
    }
    void tick()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [id, nonce])
  return { job: job && job.id === id ? job : null, error, refresh }
}

export function useHistory(refreshKey: unknown) {
  const [jobs, setJobs] = useState<JobSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(() => {
    api
      .jobs()
      .then((j) => {
        setJobs(j)
        setError(null)
      })
      .catch((e: Error) => setError(e.message))
  }, [])
  useEffect(reload, [reload, refreshKey])
  return { jobs, error, reload }
}

export function useHealth() {
  const [health, setHealth] = useState<Health | null>(null)
  const [down, setDown] = useState(false)
  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setDown(true))
  }, [])
  return { health, down }
}

export const DEFAULT_EXPORT: ExportSettings = { sr: 44100, bits: 24 }
