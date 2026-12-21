/*
 * Kits are kept in the browser's private file storage (OPFS), laid out like the desktop
 * version's data folder:  jobs/<id>/meta.json, source.<ext>, mix.wav, kit/<sample paths>
 */
let rootPromise: Promise<FileSystemDirectoryHandle> | null = null

function root() {
  rootPromise ??= (async () => {
    // Ask the browser not to clear the kits when space runs low.
    navigator.storage.persist?.().catch(() => {})
    const r = await navigator.storage.getDirectory()
    return r.getDirectoryHandle('crate-scraper', { create: true })
  })()
  return rootPromise
}

async function dirFor(parts: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
  let d = await root()
  for (const p of parts) d = await d.getDirectoryHandle(p, { create })
  return d
}

function split(path: string): [string[], string] {
  const parts = path.split('/').filter(Boolean)
  const name = parts.pop()!
  return [parts, name]
}

export async function readFile(path: string): Promise<File | null> {
  try {
    const [dirs, name] = split(path)
    const d = await dirFor(dirs, false)
    return await (await d.getFileHandle(name)).getFile()
  } catch {
    return null
  }
}

export async function writeFile(path: string, data: Blob | Uint8Array | ArrayBuffer | string): Promise<void> {
  const [dirs, name] = split(path)
  const d = await dirFor(dirs, true)
  const h = await d.getFileHandle(name, { create: true })
  const w = await (h as any).createWritable()
  await w.write(data)
  await w.close()
}

export async function remove(path: string): Promise<void> {
  try {
    const [dirs, name] = split(path)
    const d = await dirFor(dirs, false)
    await d.removeEntry(name, { recursive: true })
  } catch {
    /* not there */
  }
}

export async function listDirs(path: string): Promise<string[]> {
  try {
    const d = await dirFor(path.split('/').filter(Boolean), false)
    const out: string[] = []
    for await (const [name, h] of (d as any).entries()) if (h.kind === 'directory') out.push(name)
    return out
  } catch {
    return []
  }
}

export async function listDir(path: string): Promise<{ name: string; kind: 'file' | 'directory' }[]> {
  try {
    const d = await dirFor(path.split('/').filter(Boolean), false)
    const out: { name: string; kind: 'file' | 'directory' }[] = []
    for await (const [name, h] of (d as any).entries()) out.push({ name, kind: h.kind })
    return out
  } catch {
    return []
  }
}

export async function readJSON<T>(path: string): Promise<T | null> {
  const f = await readFile(path)
  if (!f) return null
  try {
    return JSON.parse(await f.text()) as T
  } catch {
    return null
  }
}
