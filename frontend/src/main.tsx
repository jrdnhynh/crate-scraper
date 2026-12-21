import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { boot } from './engine/boot'
import { setEngineMode } from './mode'
import './index.css'

const root = createRoot(document.getElementById('root')!)

boot()
  .then((mode) => {
    setEngineMode(mode)
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
  .catch((e) => {
    root.render(
      <div style={{ padding: 24, fontFamily: 'monospace' }}>
        Crate Scraper couldn't start: {String(e?.message ?? e)}
      </div>,
    )
  })
