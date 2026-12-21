import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Cross-origin isolation lets the CPU fallback of the stem splitter use several threads.
// The same headers are set in vercel.json (website) and desktop/main.cjs (desktop app).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  server: {
    port: 5173,
    headers: isolation,
    // Only used with the Python server version (start.bat). The browser version needs no server.
    proxy: process.env.CRATE_SERVER ? { '/api': 'http://127.0.0.1:8000' } : undefined,
  },
  preview: { headers: isolation },
})
