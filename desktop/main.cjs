// Crate Scraper desktop app (Windows / Mac / Linux).
//
// It is the same app as the website: the built site sits inside the app and is served from
// this computer (127.0.0.1) to the app window. Stem splitting runs on the graphics card through
// WebGPU, the analysis runs in the window's own Python (Pyodide), and kits are stored by the app.
// Nothing is downloaded or uploaded while you use it, and there is no server to wait for.
const { app, BrowserWindow, shell, Menu, dialog } = require('electron')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

// A fixed address, because the browser storage that holds your kits belongs to it.
const PORT = 47231
const SITE = path.join(__dirname, 'site')

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2', '.zip': 'application/zip',
  '.whl': 'application/zip', '.txt': 'text/plain',
}

// Use the fast graphics card on laptops that have two.
app.commandLine.appendSwitch('force_high_performance_gpu')
app.commandLine.appendSwitch('enable-unsafe-webgpu')

function serve() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      if (rel.endsWith('/')) rel += 'index.html'
      const file = path.normalize(path.join(SITE, rel))
      if (!file.startsWith(SITE)) {
        res.writeHead(403).end()
        return
      }
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
          return
        }
        res.writeHead(200, {
          'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Content-Length': st.size,
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'credentialless',
          'Cache-Control': 'no-cache',
        })
        if (req.method === 'HEAD') res.end()
        else fs.createReadStream(file).pipe(res)
      })
    })
    server.on('error', reject)
    server.listen(PORT, '127.0.0.1', () => resolve(server))
  })
}

let win = null

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#7a8590',
    title: 'Crate Scraper',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  win.loadURL(`http://127.0.0.1:${PORT}/#/upload`)
  // Links to other websites open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(`http://127.0.0.1:${PORT}`)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${PORT}`)) {
      e.preventDefault()
      shell.openExternal(url)
    }
  })
  win.on('closed', () => (win = null))
}

// Only one copy at a time (two would fight over the same kits).
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }],
        },
      ]),
    )
    try {
      await serve()
    } catch (e) {
      dialog.showErrorBox('Crate Scraper', `Couldn't start: port ${PORT} on this computer is taken by another program.\n\n${e.message}`)
      app.quit()
      return
    }
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  app.on('window-all-closed', () => app.quit())
}
