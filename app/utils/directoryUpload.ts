/** A file plus the directory path it should land in, relative to the target. */
export interface UploadEntry {
  file: File
  /** e.g. "Photos/2026". Empty string means the target folder itself. */
  path: string
}

/**
 * Something on disk that never reached the queue, and why.
 *
 * These used to be dropped in silence, which is why a folder upload could come
 * out smaller than the folder and there was nothing to look at. macOS is full
 * of items the browser will not hand over — iCloud files whose bytes live in
 * the cloud, package directories, `Icon\r` — and each one has to be nameable
 * after the fact.
 */
export interface SkippedEntry {
  /** Path as it appeared on disk, e.g. "Photos/2026/a.jpg". */
  path: string
  reason: string
  /**
   * True when dropping it was the intended behaviour, not a fault — a
   * `.DS_Store` and a file the disk would not open both belong in the report,
   * but only one of them is worth remembering after a reload.
   */
  deliberate?: boolean
}

export interface Collected {
  entries: UploadEntry[]
  skipped: SkippedEntry[]
}

export const MAX_ENTRIES = 5000
export const MAX_DEPTH = 20

/**
 * Files chosen through an `<input webkitdirectory>`.
 *
 * The browser sets `webkitRelativePath` to the full path including the picked
 * folder's own name, so "Photos/2026/a.jpg" recreates Photos/2026 under the
 * target rather than dumping everything flat.
 */
export function entriesFromInput(files: FileList | File[]): Collected {
  const entries: UploadEntry[] = []
  const skipped: SkippedEntry[] = []

  for (const file of Array.from(files)) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? ''
    const shown = rel || file.name

    if (isJunk(file.name)) {
      skipped.push({ path: shown, reason: junkReason(file.name), deliberate: true })
      continue
    }

    // The same cap the drop walker uses. Without it here, a picked folder of
    // 40,000 files was accepted and only failed later, deep in the queue.
    if (entries.length >= MAX_ENTRIES) {
      skipped.push({ path: shown, reason: `Over the ${MAX_ENTRIES}-file limit for one upload` })
      continue
    }

    const parts = rel.split('/').filter(Boolean)
    parts.pop() // drop the filename, keep the directories
    const dirs = parts.slice(0, MAX_DEPTH)

    if (parts.length > MAX_DEPTH) {
      skipped.push({
        path: shown,
        reason: `Nested more than ${MAX_DEPTH} folders deep`,
      })
      continue
    }

    entries.push({ file, path: dirs.join('/') })
  }

  return { entries, skipped }
}

/**
 * Files from a drop, including the contents of any dropped folders.
 *
 * `dataTransfer.files` contains nothing useful for a directory — the entry has
 * to be walked through the non-standard-but-universal `webkitGetAsEntry` API.
 * Falls back to the flat file list where that is unavailable.
 */
export async function entriesFromDrop(dt: DataTransfer): Promise<Collected> {
  const items = Array.from(dt.items ?? [])
  const roots = items
    .filter((i) => i.kind === 'file')
    .map((i) => (typeof i.webkitGetAsEntry === 'function' ? i.webkitGetAsEntry() : null))

  if (!roots.some(Boolean)) {
    return entriesFromInput(dt.files)
  }

  const ctx: Collected = { entries: [], skipped: [] }
  for (const root of roots) {
    if (root) await walk(root, '', ctx)
  }
  return ctx
}

async function walk(entry: FileSystemEntry, prefix: string, ctx: Collected): Promise<void> {
  const shown = prefix ? `${prefix}/${entry.name}` : entry.name

  if (ctx.entries.length >= MAX_ENTRIES) {
    ctx.skipped.push({ path: shown, reason: `Over the ${MAX_ENTRIES}-file limit for one upload` })
    return
  }

  if (entry.isFile) {
    const result = await toFile(entry as FileSystemFileEntry)

    if (!result.file) {
      /*
       * The interesting failure.
       *
       * `entry.file()` rejects for anything the browser cannot actually read:
       * an iCloud file that was evicted to the cloud, a file inside a macOS
       * package the sandbox will not open, a symlink to somewhere it is not
       * allowed to follow. The DOMException name is the only clue there is, so
       * it goes straight into the report.
       */
      ctx.skipped.push({ path: shown, reason: readErrorReason(result.error) })
      return
    }

    if (isJunk(result.file.name)) {
      ctx.skipped.push({ path: shown, reason: junkReason(result.file.name), deliberate: true })
      return
    }

    ctx.entries.push({ file: result.file, path: prefix })
    return
  }

  if (!entry.isDirectory) {
    ctx.skipped.push({ path: shown, reason: 'Not a file or a folder' })
    return
  }

  const depth = prefix ? prefix.split('/').length : 0
  if (depth >= MAX_DEPTH) {
    ctx.skipped.push({ path: shown, reason: `Nested more than ${MAX_DEPTH} folders deep` })
    return
  }

  const dir = await readAll(entry as FileSystemDirectoryEntry)
  if (dir.error) {
    ctx.skipped.push({ path: shown, reason: readErrorReason(dir.error) })
  }
  for (const child of dir.entries) {
    await walk(child, shown, ctx)
  }
}

/**
 * `readEntries` returns at most ~100 entries per call and signals the end with
 * an empty batch, so a large directory needs repeated reads. Reading once is
 * the classic bug here — it silently truncates big folders.
 *
 * A read error mid-way keeps what arrived and reports the rest as lost, rather
 * than pretending the folder ended there.
 */
function readAll(
  dir: FileSystemDirectoryEntry,
): Promise<{ entries: FileSystemEntry[]; error?: unknown }> {
  return new Promise((resolve) => {
    const reader = dir.createReader()
    const all: FileSystemEntry[] = []

    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch.length) return resolve({ entries: all })
          all.push(...batch)
          readBatch()
        },
        (error) => resolve({ entries: all, error }),
      )
    }
    readBatch()
  })
}

function toFile(entry: FileSystemFileEntry): Promise<{ file: File | null; error?: unknown }> {
  return new Promise((resolve) =>
    entry.file(
      (file) => resolve({ file }),
      (error) => resolve({ file: null, error }),
    ),
  )
}

/**
 * Turns a DOMException into something a person can act on.
 *
 * The names are the ones Chromium's file-entry bridge actually produces; the
 * bare message ("A requested file or directory could not be found") reads as a
 * bug in the app rather than a file that is not on this disk.
 */
function readErrorReason(error: unknown): string {
  const name = (error as DOMException | undefined)?.name ?? ''
  const detail = (error as DOMException | undefined)?.message

  switch (name) {
    case 'NotFoundError':
      return 'Not on this disk — an iCloud or network file that has not been downloaded'
    case 'NotReadableError':
      return 'Locked or in use by another program'
    case 'SecurityError':
      return 'The browser is not allowed to read it'
    case 'NoModificationAllowedError':
    case 'InvalidStateError':
      return 'Changed on disk while it was being read'
    default:
      return detail ? `Could not be read — ${detail}` : 'Could not be read'
  }
}

/** Filesystem noise nobody means to upload. */
function isJunk(name: string): boolean {
  return (
    name === '.DS_Store' ||
    name === 'Thumbs.db' ||
    name === 'desktop.ini' ||
    name === '.localized' ||
    // The custom folder icon macOS writes: named "Icon" plus a carriage return,
    // zero bytes, and the picture itself lives in a resource fork we cannot read.
    name === 'Icon\r'
  )
}

function junkReason(name: string): string {
  return `System file (${JSON.stringify(name)}) — skipped on purpose`
}

/** Unique directory paths that need to exist before uploading. */
export function directoriesIn(entries: UploadEntry[]): string[] {
  return [...new Set(entries.map((e) => e.path).filter(Boolean))]
}
