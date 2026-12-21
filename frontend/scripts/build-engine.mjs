// Packs the Python side of the browser engine into public/engine/crate-py.zip:
// the analysis code from backend/app (shared with the server version), the browser
// replacements in engine/py, and the pure-Python libraries it needs (engine/wheels).
// Runs automatically before `npm run dev` and `npm run build`.
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, unzipSync } from 'fflate'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const files = {}

function walk(dir, base, filter = () => true) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === '__pycache__') continue
    if (statSync(p).isDirectory()) walk(p, base, filter)
    else if (filter(p)) files[relative(base, p).split('\\').join('/')] = readFileSync(p)
  }
}

// Shared analysis code. The web server parts and the PyTorch stem splitter stay out.
const SERVER_ONLY = new Set(['main.py', 'jobs.py', 'separation.py'])
for (const name of readdirSync(join(root, 'backend', 'app'))) {
  if (name.endsWith('.py') && !SERVER_ONLY.has(name)) files[`app/${name}`] = readFileSync(join(root, 'backend', 'app', name))
}
walk(join(root, 'engine', 'py', 'app'), join(root, 'engine', 'py'))
files['crate_browser.py'] = readFileSync(join(root, 'engine', 'py', 'crate_browser.py'))
walk(join(root, 'engine', 'py', 'stubs'), join(root, 'engine', 'py', 'stubs'))

// Wheels are zip files laid out like site-packages: unpack them in.
for (const name of readdirSync(join(root, 'engine', 'wheels'))) {
  if (!name.endsWith('.whl')) continue
  const inner = unzipSync(readFileSync(join(root, 'engine', 'wheels', name)))
  for (const [path, data] of Object.entries(inner)) {
    if (path.includes('/tests/')) continue
    files[path] = data
  }
}

const out = join(root, 'frontend', 'public', 'engine')
mkdirSync(out, { recursive: true })
const zip = zipSync(files, { level: 6 })
writeFileSync(join(out, 'crate-py.zip'), zip)
console.log(`engine: crate-py.zip (${Object.keys(files).length} files, ${(zip.length / 1024).toFixed(0)} KB)`)

// ONNX Runtime's WebAssembly files (the engine that runs the stem splitting network). They're
// loaded from /ort/ rather than bundled, so its helper threads start ONNX Runtime's own script.
const ortSrc = join(root, 'frontend', 'node_modules', 'onnxruntime-web', 'dist')
const ortOut = join(root, 'frontend', 'public', 'ort')
mkdirSync(ortOut, { recursive: true })
for (const name of readdirSync(ortSrc)) {
  if (/^ort-wasm-simd-threaded\.asyncify\.(wasm|mjs)$/.test(name)) writeFileSync(join(ortOut, name), readFileSync(join(ortSrc, name)))
}
