import { describe, expect, it } from 'vitest'
import { directoriesIn, entriesFromDrop, entriesFromInput } from '~/utils/directoryUpload'

function file(name: string, relativePath?: string): File {
  const f = new File(['x'], name)
  if (relativePath !== undefined) {
    Object.defineProperty(f, 'webkitRelativePath', { value: relativePath })
  }
  return f
}

/** Minimal stand-ins for the FileSystemEntry API a drop provides. */
function fileEntry(name: string) {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file: (cb: (f: File) => void) => cb(file(name)),
  } as unknown as FileSystemEntry
}

/** A file the browser refuses to hand over — an evicted iCloud file, say. */
function unreadableEntry(name: string, errorName = 'NotFoundError') {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file: (_ok: unknown, fail: (e: unknown) => void) => fail({ name: errorName, message: 'nope' }),
  } as unknown as FileSystemEntry
}

function dirEntry(name: string, children: FileSystemEntry[], batchSize = 100) {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let i = 0
      return {
        // readEntries hands back a limited batch and signals the end with an
        // empty one — the real API behaves this way and truncates if you only
        // read once.
        readEntries: (cb: (e: FileSystemEntry[]) => void) => {
          const batch = children.slice(i, i + batchSize)
          i += batch.length
          cb(batch)
        },
      }
    },
  } as unknown as FileSystemEntry
}

function drop(entries: FileSystemEntry[], files: File[] = []): DataTransfer {
  return {
    items: entries.map((e) => ({ kind: 'file', webkitGetAsEntry: () => e })),
    files,
  } as unknown as DataTransfer
}

describe('entriesFromInput', () => {
  it('keeps the directory structure from webkitRelativePath', () => {
    const { entries } = entriesFromInput([
      file('a.jpg', 'Photos/2026/a.jpg'),
      file('b.jpg', 'Photos/b.jpg'),
    ])
    expect(entries.map((e) => e.path)).toEqual(['Photos/2026', 'Photos'])
  })

  it('treats a file with no relative path as belonging to the target folder', () => {
    expect(entriesFromInput([file('loose.txt')]).entries[0]!.path).toBe('')
  })

  it('drops filesystem noise nobody means to upload', () => {
    const { entries } = entriesFromInput([
      file('.DS_Store', 'Photos/.DS_Store'),
      file('Thumbs.db', 'Photos/Thumbs.db'),
      file('Icon\r', 'Photos/Icon\r'),
      file('real.jpg', 'Photos/real.jpg'),
    ])
    expect(entries.map((e) => e.file.name)).toEqual(['real.jpg'])
  })

  it('names every skipped item and why, rather than dropping it silently', () => {
    const { skipped } = entriesFromInput([
      file('.DS_Store', 'Photos/.DS_Store'),
      file('real.jpg', 'Photos/real.jpg'),
    ])
    expect(skipped).toHaveLength(1)
    expect(skipped[0]!.path).toBe('Photos/.DS_Store')
    expect(skipped[0]!.reason).toMatch(/System file/)
  })
})

describe('entriesFromDrop', () => {
  it('walks a dropped directory recursively', async () => {
    const tree = dirEntry('Photos', [
      fileEntry('top.jpg'),
      dirEntry('2026', [fileEntry('deep.jpg')]),
    ])
    const { entries } = await entriesFromDrop(drop([tree]))
    expect(entries.map((e) => `${e.path}/${e.file.name}`).sort()).toEqual([
      'Photos/2026/deep.jpg',
      'Photos/top.jpg',
    ])
  })

  it('reports a file the browser will not hand over, with a reason', async () => {
    const { entries, skipped } = await entriesFromDrop(
      drop([dirEntry('Photos', [unreadableEntry('evicted.jpg'), fileEntry('here.jpg')])]),
    )
    expect(entries.map((e) => e.file.name)).toEqual(['here.jpg'])
    expect(skipped).toEqual([
      { path: 'Photos/evicted.jpg', reason: expect.stringContaining('iCloud') },
    ])
  })

  it('reports a folder that could only be read part way', async () => {
    const dir = {
      isFile: false,
      isDirectory: true,
      name: 'Half',
      createReader: () => ({
        readEntries: (ok: (e: FileSystemEntry[]) => void, bad: (e: unknown) => void) => {
          // First batch arrives, then the read breaks — the rest is lost, and
          // pretending the folder ended there is what hid missing files.
          if (!(dir as any).read) {
            ;(dir as any).read = true
            return ok([fileEntry('got.jpg')])
          }
          bad({ name: 'NotReadableError', message: 'gone' })
        },
      }),
    } as unknown as FileSystemEntry

    const { entries, skipped } = await entriesFromDrop(drop([dir]))
    expect(entries.map((e) => e.file.name)).toEqual(['got.jpg'])
    expect(skipped[0]!.path).toBe('Half')
  })

  it('reads directories larger than one readEntries batch', async () => {
    // The classic bug: reading once silently truncates a big folder.
    const many = Array.from({ length: 250 }, (_, i) => fileEntry(`f${i}.jpg`))
    const { entries } = await entriesFromDrop(drop([dirEntry('Big', many, 100)]))
    expect(entries).toHaveLength(250)
  })

  it('handles loose files dropped alongside a folder', async () => {
    const { entries } = await entriesFromDrop(
      drop([fileEntry('loose.txt'), dirEntry('D', [fileEntry('in.txt')])]),
    )
    expect(entries.map((e) => e.path).sort()).toEqual(['', 'D'])
  })

  it('falls back to the flat file list when the entry API is unavailable', async () => {
    const dt = { items: [], files: [file('plain.txt')] } as unknown as DataTransfer
    const { entries } = await entriesFromDrop(dt)
    expect(entries).toEqual([{ file: expect.any(File), path: '' }])
  })

  it('stops descending past the depth cap rather than recursing forever', async () => {
    let node = dirEntry('leaf', [fileEntry('x.txt')])
    for (let i = 0; i < 30; i++) node = dirEntry(`d${i}`, [node])
    const { entries, skipped } = await entriesFromDrop(drop([node]))
    // Anything below the cap is dropped, so the deep file never appears.
    expect(entries).toHaveLength(0)
    // But it is named, which is the whole point of the report.
    expect(skipped.some((s) => /folders deep/.test(s.reason))).toBe(true)
  })
})

describe('directoriesIn', () => {
  it('returns each directory once and skips the target itself', () => {
    expect(
      directoriesIn([
        { file: file('a'), path: 'P/2026' },
        { file: file('b'), path: 'P/2026' },
        { file: file('c'), path: 'P' },
        { file: file('d'), path: '' },
      ]),
    ).toEqual(['P/2026', 'P'])
  })
})
