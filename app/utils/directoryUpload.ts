/** A file plus the directory path it should land in, relative to the target. */
export interface UploadEntry {
  file: File
  /** e.g. "Photos/2026". Empty string means the target folder itself. */
  path: string
}

const MAX_ENTRIES = 5000
const MAX_DEPTH = 20

/**
 * Files chosen through an `<input webkitdirectory>`.
 *
 * The browser sets `webkitRelativePath` to the full path including the picked
 * folder's own name, so "Photos/2026/a.jpg" recreates Photos/2026 under the
 * target rather than dumping everything flat.
 */
export function entriesFromInput(files: FileList | File[]): UploadEntry[] {
  return Array.from(files)
    .filter((f) => !isJunk(f.name))
    .map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? ''
      const parts = rel.split('/').filter(Boolean)
      parts.pop() // drop the filename, keep the directories
      return { file, path: parts.slice(0, MAX_DEPTH).join('/') }
    })
}

/**
 * Files from a drop, including the contents of any dropped folders.
 *
 * `dataTransfer.files` contains nothing useful for a directory — the entry has
 * to be walked through the non-standard-but-universal `webkitGetAsEntry` API.
 * Falls back to the flat file list where that is unavailable.
 */
export async function entriesFromDrop(dt: DataTransfer): Promise<UploadEntry[]> {
  const items = Array.from(dt.items ?? [])
  const roots = items
    .filter((i) => i.kind === 'file')
    .map((i) => (typeof i.webkitGetAsEntry === 'function' ? i.webkitGetAsEntry() : null))

  if (!roots.some(Boolean)) {
    return Array.from(dt.files)
      .filter((f) => !isJunk(f.name))
      .map((file) => ({ file, path: '' }))
  }

  const out: UploadEntry[] = []
  for (const root of roots) {
    if (root) await walk(root, '', out)
  }
  return out
}

async function walk(entry: FileSystemEntry, prefix: string, out: UploadEntry[]): Promise<void> {
  if (out.length >= MAX_ENTRIES) return

  if (entry.isFile) {
    const file = await toFile(entry as FileSystemFileEntry)
    if (file && !isJunk(file.name)) out.push({ file, path: prefix })
    return
  }

  if (!entry.isDirectory) return
  const depth = prefix ? prefix.split('/').length : 0
  if (depth >= MAX_DEPTH) return

  const next = prefix ? `${prefix}/${entry.name}` : entry.name
  for (const child of await readAll(entry as FileSystemDirectoryEntry)) {
    await walk(child, next, out)
  }
}

/**
 * `readEntries` returns at most ~100 entries per call and signals the end with
 * an empty batch, so a large directory needs repeated reads. Reading once is
 * the classic bug here — it silently truncates big folders.
 */
function readAll(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  return new Promise((resolve) => {
    const reader = dir.createReader()
    const all: FileSystemEntry[] = []

    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch.length) return resolve(all)
          all.push(...batch)
          readBatch()
        },
        () => resolve(all),
      )
    }
    readBatch()
  })
}

function toFile(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => entry.file(resolve, () => resolve(null)))
}

/** Filesystem noise nobody means to upload. */
function isJunk(name: string): boolean {
  return name === '.DS_Store' || name === 'Thumbs.db' || name === 'desktop.ini'
}

/** Unique directory paths that need to exist before uploading. */
export function directoriesIn(entries: UploadEntry[]): string[] {
  return [...new Set(entries.map((e) => e.path).filter(Boolean))]
}
