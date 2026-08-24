import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import { ZipArchive } from 'archiver'
import { describe, expect, it } from 'vitest'
import { ZIP_MAX_BYTES, ZIP_MAX_FILES, assertZipIsReasonable } from '~~/server/utils/zipFolder'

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
  const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')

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
