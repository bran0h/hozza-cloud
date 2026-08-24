import { readFileSync, globSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Reading a share link is anonymous. Writing to one is not.
 *
 * `files.owner_id` is NOT NULL and an anonymous visitor has no profile, so an
 * upload through a link was attributed to whoever *created* the link — and the
 * file details panel told the folder's owner that they owned a file a friend had
 * just put there. Requiring a session fixes the attribution at its root rather
 * than papering over it in the UI.
 */
const SERVER = resolve(__dirname, '../../server')
const shareRoutes = globSync('api/share/**/*.ts', { cwd: SERVER }).map((rel) => ({
  rel: `server/${rel}`,
  src: readFileSync(resolve(SERVER, rel), 'utf8'),
}))

/** Every route that can create or modify something. */
const writeRoutes = shareRoutes.filter(
  ({ rel }) =>
    rel.includes('uploads.post') ||
    rel.includes('folders.post') ||
    rel.includes('complete.post') ||
    rel.includes('preview-url.post'),
)

describe('writing through a share link', () => {
  it('found the write routes', () => {
    expect(writeRoutes.map((r) => r.rel).length).toBeGreaterThanOrEqual(4)
  })

  it('requires a session on every one', () => {
    const open = writeRoutes.filter(({ src }) => !/requireUser\(event\)/.test(src))
    expect(
      open.map((r) => r.rel),
      'anonymous writes cannot be attributed',
    ).toEqual([])
  })

  it('attributes the upload to the uploader, not the link', () => {
    const uploads = writeRoutes.find((r) => r.rel.includes('uploads.post'))!.src
    expect(uploads).toMatch(/owner_id: user\.id/)
    expect(uploads).not.toMatch(/owner_id: share\.createdBy/)
  })

  it('charges the uploader s own quota', () => {
    // The file is theirs; the folder it sits in belongs to someone else, which
    // is a different thing. A used_bytes trigger keyed on owner_id would
    // disagree with any other choice.
    const uploads = writeRoutes.find((r) => r.rel.includes('uploads.post'))!.src
    const quota = uploads.slice(uploads.indexOf('quota_bytes, used_bytes'))
    expect(quota).toMatch(/\.eq\('id', user\.id\)/)
  })

  it('leaves reading a link anonymous', () => {
    // The whole point of a public link. Only the write paths changed.
    const readRoutes = shareRoutes.filter(
      ({ rel }) => rel.endsWith('index.get.ts') || rel.includes('folders/[folderId].get'),
    )
    expect(readRoutes.length).toBeGreaterThan(0)
    for (const { rel, src } of readRoutes) {
      expect(src, `${rel} now demands a session to read`).not.toMatch(/requireUser\(event\)/)
    }
  })

  it('still lets an earlier anonymous uploader delete their own files', () => {
    /*
     * Rows created before this change are owned by the link's creator, so
     * ownership alone would lock the person who actually added them out of
     * removing them. The cookie remains as the fallback.
     */
    const helper = readFileSync(resolve(SERVER, 'utils/shareVisitor.ts'), 'utf8')
    expect(helper).toMatch(/row\.owner_id === me\.id/)
    expect(helper).toMatch(/row\.visitor_hash === cookieId/)
  })
})

describe('the share page says so before it fails', () => {
  const page = readFileSync(resolve(__dirname, '../../app/pages/s/[token]/[[id]].vue'), 'utf8')

  it('offers signing in rather than a button that 401s', () => {
    expect(page).toContain('Sign in to upload')
    expect(page).toMatch(/needsSignIn/)
  })

  it('sends them back to the folder they were looking at', () => {
    // Not to a generic drive they may not even have.
    expect(page).toMatch(/query: \{ next: route\.fullPath \}/)
  })

  it('does not offer upload actions in the menu that would fail', () => {
    // "Sign in to upload…" in place of the upload entries. The zip entry rides
    // alongside because downloading is a read and needs no account.
    expect(page).toMatch(/if \(needsSignIn\.value\) return \[[^\]]*'Sign in to upload…'/)
    expect(page).not.toMatch(/if \(needsSignIn\.value\) return \[[^\]]*'Upload files…'/)
  })
})
