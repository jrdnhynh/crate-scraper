// Copies the parts of Pyodide (Python for the browser) that Crate Scraper needs into
// public/pyodide/<version>/, so the site and the desktop app serve them themselves.
// Downloads from the official Pyodide CDN the first time; later builds re-use the files.
// Set PYODIDE_SRC to a folder with an unpacked Pyodide release to copy from there instead.
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PYODIDE_VERSION = '314.0.8'
const CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`
const PACKAGES = ['numpy', 'scipy', 'soundfile', 'soxr', 'cffi', 'msgpack', 'joblib', 'lazy_loader', 'decorator', 'typing_extensions', 'platformdirs']
const CORE = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'pyodide', PYODIDE_VERSION)
const src = process.env.PYODIDE_SRC

async function get(name) {
  const dest = join(out, name)
  if (existsSync(dest)) return readFileSync(dest)
  let data
  if (src) data = readFileSync(join(src, name))
  else {
    const res = await fetch(CDN + name)
    if (!res.ok) throw new Error(`Couldn't download ${CDN + name} (${res.status})`)
    data = Buffer.from(await res.arrayBuffer())
  }
  writeFileSync(dest, data)
  console.log(`pyodide: ${name} (${(data.length / 1048576).toFixed(1)} MB)`)
  return data
}

mkdirSync(out, { recursive: true })
for (const f of CORE) await get(f)
const lock = JSON.parse(readFileSync(join(out, 'pyodide-lock.json'), 'utf8'))
const need = new Set()
const visit = (raw) => {
  const name = raw.toLowerCase().replace(/[-_.]+/g, '-')
  const p = lock.packages[name]
  if (!p) throw new Error(`Pyodide has no package called ${name}`)
  if (need.has(name)) return
  need.add(name)
  for (const d of p.depends) visit(d)
}
PACKAGES.forEach(visit)
for (const name of need) await get(lock.packages[name].file_name)
console.log(`pyodide: ${need.size} packages ready in public/pyodide/${PYODIDE_VERSION}`)
