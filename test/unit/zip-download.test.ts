import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import { ZipArchive } from 'archiver'
import { describe, expect, it } from 'vitest'
import { ZIP_MAX_BYTES, ZIP_MAX_FILES, assertZipIsReasonable } from '~~/server/utils/zipFolder'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

const entry = (
  over: Partial<{ id: string; name: string; mimeType: string; path: string }> = {},
) => ({
  id: 'f1',
  name: 'a.txt',
  mimeType: 'text/plain',
  path: 'a.txt',
  ...over,
})

/**
 * "Download 12 files" used to open 12 popups and warn that the browser might
 * block them. A zip is one navigation — but it is built inside an invocation
 * with a time limit, so it has to refuse what it cannot finish.
 */
describe('what it will refuse', () => {
  it('an empty folder, rather than sending a zip of nothing', () => {
    expect(() => assertZipIsReasonable([], 0)).toThrowError(/nothing in that folder/i)
  })

  it('too many files, with the count in the message', () => {
    const many = Array.from({ length: ZIP_MAX_FILES + 1 }, (_, i) => entry({ id: `f${i}` }))
    expect(() => assertZipIsReasonable(many, 1024)).toThrowError(
      new RegExp(`${ZIP_MAX_FILES + 1} files`),
    )
  })

  it('too many bytes', () => {
    /*
     * A zip killed at the function timeout hands the browser a truncated file
     * with no error at all, which is worse than a refusal that explains itself.
     */
    expect(() => assertZipIsReasonable([entry()], ZIP_MAX_BYTES + 1)).toThrowError(/too large/i)
  })

  it('but accepts a folder right at the limits', () => {
    const atLimit = Array.from({ length: ZIP_MAX_FILES }, (_, i) => entry({ id: `f${i}` }))
    expect(() => assertZipIsReasonable(atLimit, ZIP_MAX_BYTES)).not.toThrow()
  })
})

/**
 * The archive itself, end to end: archiver 8 publishes its formats as classes
 * rather than the factory every example shows, so this is worth proving rather
 * than assuming.
 */
describe('the archive it produces', () => {
  it('is a real zip, with the folder structure intact', async () => {
    const archive = new ZipArchive({ zlib: { level: 6 } })
    const chunks: Buffer[] = []
    archive.on('data', (c: Buffer) => chunks.push(c))
    const ended = new Promise((r) => archive.on('end', r))

    archive.append(Readable.from([Buffer.from('hello')]), { name: 'notes/one.txt' })
    // store: true is the path media takes — deflating a JPEG burns the CPU this
    // has least of, for nothing.
    archive.append(Readable.from([Buffer.from('not-really-a-jpeg')]), {
      name: 'photos/two.jpg',
      store: true,
    })
    await archive.finalize()
    await ended

    const zip = Buffer.concat(chunks)
    expect(zip.subarray(0, 2).toString()).toBe('PK')
    // Paths survive, which is what makes the archive open with the shape the
    // drive had.
    expect(zip.includes(Buffer.from('notes/one.txt'))).toBe(true)
    expect(zip.includes(Buffer.from('photos/two.jpg'))).toBe(true)
  })
})

describe('how it is requested', () => {
  it('is a navigation, not a fetch', () => {
    /*
     * Fetching it would mean holding the whole archive in JavaScript memory
     * before anything could be saved — which defeats streaming it.
     */
    for (const rel of ['app/pages/drive/[[id]].vue', 'app/pages/s/[token]/[[id]].vue']) {
      const fn = read(rel).slice(read(rel).indexOf('function downloadZip('))
      const body = fn.slice(0, fn.indexOf('\n}'))
      expect(body, rel).toMatch(/window\.location\.href/)
      expect(body, rel).not.toMatch(/\$fetch/)
    }
  })

  it('needs only read access, since it copies nothing', () => {
    expect(read('server/api/folders/[id]/zip.get.ts')).toMatch(/requireFolderRead/)
  })

  it('stays inside the share when asked through a link', () => {
    const share = read('server/api/share/[token]/folders/[folderId]/zip.get.ts')
    expect(share).toMatch(/assertFolderInShare/)
    // And needs no account: a read through a public link never has.
    expect(share).not.toMatch(/requireUser/)
  })
})

/**
 * A selection can be files, folders, or a mix — and unlike a folder it cannot be
 * named by a single id, which is what makes the request shape awkward.
 */
describe('zipping a selection', () => {
  const endpoint = read('server/api/download/zip.get.ts')
  const drive = read('app/pages/drive/[[id]].vue')

  it('is a navigation with the ids in the query', () => {
    /*
     * The download must be a navigation (a fetch would buffer the whole archive
     * before anything could be saved), and a navigation carries no body — so the
     * ids go in the URL.
     */
    const fn = drive.slice(drive.indexOf('function downloadSelectionZip('))
    const body = fn.slice(0, fn.indexOf('\n}'))
    expect(body).toMatch(/window\.location\.href/)
    expect(body).not.toMatch(/\$fetch/)
    expect(body).toMatch(/URLSearchParams/)
  })

  it('caps the count, because a URL has a length', () => {
    // 100 uuids is about 3.7 KB, inside the 8 KB request line most servers
    // allow. Beyond that, the folder route has no such limit.
    expect(endpoint).toMatch(/MAX_SELECTION = 100/)
    expect(endpoint).toMatch(/download the whole folder instead/)
  })

  it('ignores anything that is not an id', () => {
    // The query is user input; a stray value must not reach a query.
    expect(endpoint).toMatch(/\^\[0-9a-f-\]\{36\}\$/)
  })

  it('checks read access once per folder, not once per file', () => {
    // A selection is almost always within one folder, and the check is an RPC.
    expect(endpoint).toMatch(/checked\.has\(file\.folder_id\)/)
    expect(endpoint).toMatch(/requireFolderRead\(event, folderId\)/)
  })

  it('nests a selected folder under its own name', () => {
    // So a mixed selection opens with the shape it had on screen.
    expect(endpoint).toMatch(/path: `\$\{sub\.rootName\}\/\$\{entry\.path\}`/)
  })

  it('renames rather than overwrites when two paths collide', () => {
    /*
     * Two folders each holding `notes.txt` at their root, or the same name from
     * two places — inside a zip the second silently replaces the first.
     */
    expect(endpoint).toMatch(/while \(used\.has\(`\$\{stem\} \(\$\{n\}\)\$\{ext\}`\)\) n\+\+/)
  })

  it('keeps the per-file downloads as a second option', () => {
    // Two or three files through a browser that allows it needs no zip at all.
    expect(drive).toMatch(/Download \$\{files\} file\$\{files === 1 \? '' : 's'\} separately/)
  })
})
