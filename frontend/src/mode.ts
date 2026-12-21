import type { EngineMode } from './engine/boot'

let mode: EngineMode = 'browser'
export const setEngineMode = (m: EngineMode) => {
  mode = m
}
/** true when everything runs in this browser tab (website or desktop app), false with the Python server. */
export const inBrowser = () => mode === 'browser'

/** Running inside the desktop app (Electron) rather than a normal browser tab. */
export const inDesktopApp = () => navigator.userAgent.includes('Electron')

/** The Windows installer, published on the GitHub repository's Releases page by .github/workflows/desktop.yml. */
export const DESKTOP_DOWNLOAD_URL: string =
  import.meta.env.VITE_DESKTOP_DOWNLOAD_URL || 'https://github.com/jrdnhynh/crate-scraper/releases/latest/download/CrateScraper-Setup.exe'
